import { trusted, type Types } from 'mongoose';
import type { z } from 'zod';
import type { AppContext } from '../../context.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { ConflictError, NotFoundError } from '../../errors/AppError.js';
import { paginate } from '../../utils/pagination.js';
import { AuditLogModel } from '../audit/auditLog.model.js';
import { auditRequest, recordAudit } from '../audit/audit.service.js';
import { UserModel } from '../users/user.model.js';
import { AssignmentModel } from './assignment.model.js';
import type { listOfficerAssignmentsQuerySchema, policeStatsQuerySchema } from './operations.validation.js';
import { PoliceCaseModel, type CaseStatus } from './policeCase.model.js';
import { PoliceOfficerModel } from './policeOfficer.model.js';
import { getStationScope, includesId } from './scope.js';

type Meta = { ip?: string; userAgent?: string; requestId?: string };

const DAYS = 14;
/** Case statuses during which officers are on an active, authorised assignment. */
export const TRACKABLE_CASE_STATUSES: readonly CaseStatus[] = ['assigned', 'acknowledged', 'en_route', 'on_scene'];
/** A position older than this is flagged as stale (the officer's device stopped reporting). */
export const STALE_LOCATION_SECONDS = 5 * 60;
/** One audit entry per person per case per window, so polling does not flood the audit log. */
const TRACKING_AUDIT_WINDOW_MS = 15 * 60_000;

export const TRACKING_POLICY =
  'Positions are shown only for officers holding an active assignment on this case, only while they are on duty and sharing their location. Off duty, the stored position is erased. No location history is kept, and every viewer is recorded in the audit log.';

/**
 * Police dashboard operations: statistics, live tracking during an assignment, and officer
 * assignment history. Every query is limited to the caller's stations (row-level scope).
 */
export function createPoliceOperationsService(ctx: AppContext) {
  async function scopeFor(auth: AuthContext, stationId?: string): Promise<Types.ObjectId[]> {
    const scope = await getStationScope(auth.userId);
    if (!stationId) return scope;
    return includesId(scope, stationId) ? scope.filter((s) => String(s) === stationId) : [];
  }

  return {
    async stats(auth: AuthContext, query: z.output<typeof policeStatsQuerySchema>) {
      const stations = await scopeFor(auth, query.stationId);
      const now = ctx.now();
      const since = new Date(now.getTime() - DAYS * 24 * 3600_000);
      const inScope = { station: trusted({ $in: stations }) };
      const [byStatus, daily, openSos, officers, busy] = await Promise.all([
        PoliceCaseModel.aggregate<{ _id: string; n: number }>([
          { $match: { station: { $in: stations } } },
          { $group: { _id: '$status', n: { $sum: 1 } } },
        ]),
        PoliceCaseModel.aggregate<{ _id: string; n: number }>([
          { $match: { station: { $in: stations }, createdAt: { $gte: since } } },
          {
            $group: {
              _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'Asia/Kathmandu' } },
              n: { $sum: 1 },
            },
          },
        ]),
        PoliceCaseModel.countDocuments({ ...inScope, isSos: true, status: trusted({ $nin: ['resolved', 'closed', 'rejected'] }) }),
        PoliceOfficerModel.find({ staffRole: 'police_officer', stationIds: trusted({ $in: stations }) })
          .select('user dutyStatus')
          .lean(),
        AssignmentModel.distinct('officer', { isActive: true, role: 'primary', station: trusted({ $in: stations }) }),
      ]);
      const n = (...keys: string[]) => keys.reduce((sum, k) => sum + (byStatus.find((r) => r._id === k)?.n ?? 0), 0);
      const onDuty = officers.filter((o) => o.dutyStatus === 'on_duty');
      const series: { date: string; count: number }[] = [];
      for (let i = DAYS - 1; i >= 0; i--) {
        const day = new Date(now.getTime() - i * 24 * 3600_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kathmandu' });
        series.push({ date: day, count: daily.find((d) => d._id === day)?.n ?? 0 });
      }
      return {
        cases: {
          total: byStatus.reduce((sum, r) => sum + r.n, 0),
          pending: n('new'),
          underVerification: n('under_verification'),
          verified: n('triaged'),
          assigned: n('assigned', 'acknowledged'),
          inProgress: n('en_route', 'on_scene'),
          resolved: n('resolved'),
          completed: n('closed'),
          rejected: n('rejected'),
          other: n('escalated', 'reopened'),
          openSos,
          byStatus: Object.fromEntries(byStatus.map((r) => [r._id, r.n])),
        },
        casesPerDay: series,
        officers: {
          total: officers.length,
          onDuty: onDuty.length,
          available: onDuty.filter((o) => !busy.some((b) => String(b) === String(o.user))).length,
        },
        generatedAt: now.toISOString(),
      };
    },

    /**
     * Live position of the officers on ONE case, only while that case is actively assigned.
     * Viewing is audited (at most once per viewer per case per 15 minutes, so polling does not
     * flood the log, but every person who looked is on record).
     */
    async tracking(auth: AuthContext, id: string, meta: Meta) {
      const doc = await PoliceCaseModel.findById(id).select('caseNumber station status incidentLocation').lean();
      if (!doc || !includesId(await getStationScope(auth.userId), doc.station)) {
        throw new NotFoundError('Case not found', 'CASE_NOT_FOUND');
      }
      if (!TRACKABLE_CASE_STATUSES.includes(doc.status)) {
        throw new ConflictError(
          'Officer locations are only available while the case is actively assigned',
          'TRACKING_NOT_ACTIVE',
        );
      }
      const assignments = await AssignmentModel.find({ case: doc._id, isActive: true }).sort({ role: 1, assignedAt: 1 }).lean();
      const officerIds = assignments.map((a) => a.officer);
      const [users, profiles] = await Promise.all([
        UserModel.find({ _id: trusted({ $in: officerIds }) }).select('displayName').lean(),
        PoliceOfficerModel.find({ user: trusted({ $in: officerIds }) })
          .select('user badgeNumber dutyStatus lastLocation lastLocationAt')
          .lean(),
      ]);
      const now = ctx.now();
      const since = new Date(now.getTime() - TRACKING_AUDIT_WINDOW_MS);
      const recentlyAudited = await AuditLogModel.exists({
        action: 'case.track_officers',
        actor: auth.userId,
        targetId: doc._id,
        createdAt: trusted({ $gte: since }),
      });
      if (!recentlyAudited) {
        await recordAudit({
          action: 'case.track_officers',
          actor: { id: auth.userId, role: auth.role },
          target: { type: 'PoliceCase', id: doc._id },
          summary: `Viewed live officer positions for case ${doc.caseNumber}`,
          request: auditRequest(meta),
        });
      }
      return {
        caseId: String(doc._id),
        caseNumber: doc.caseNumber,
        caseStatus: doc.status,
        incidentLocation: doc.incidentLocation,
        officers: assignments.map((a) => {
          const profile = profiles.find((p) => String(p.user) === String(a.officer));
          const located = profile?.dutyStatus === 'on_duty' && profile.lastLocation && profile.lastLocationAt;
          const ageSeconds = located ? Math.max(0, Math.round((now.getTime() - (profile.lastLocationAt as Date).getTime()) / 1000)) : undefined;
          return {
            officerId: String(a.officer),
            displayName: users.find((u) => String(u._id) === String(a.officer))?.displayName ?? '',
            badgeNumber: profile?.badgeNumber ?? '',
            role: a.role,
            assignmentStatus: a.status,
            dutyStatus: profile?.dutyStatus ?? 'off_duty',
            ...(located
              ? {
                  location: profile.lastLocation,
                  locationAt: (profile.lastLocationAt as Date).toISOString(),
                  locationAgeSeconds: ageSeconds,
                }
              : {}),
            stale: ageSeconds === undefined || ageSeconds > STALE_LOCATION_SECONDS,
          };
        }),
        policy: TRACKING_POLICY,
        retrievedAt: now.toISOString(),
      };
    },

    /** Every assignment an officer has held at the caller's stations, newest first. */
    async officerAssignments(auth: AuthContext, officerId: string, query: z.output<typeof listOfficerAssignmentsQuerySchema>) {
      const scope = await getStationScope(auth.userId);
      const profile = await PoliceOfficerModel.findOne({ user: officerId, staffRole: 'police_officer' }).select('stationIds').lean();
      if (!profile || !profile.stationIds.some((s) => includesId(scope, s))) {
        throw new NotFoundError('Officer not found', 'OFFICER_NOT_FOUND');
      }
      const page = await paginate(AssignmentModel, { officer: officerId, station: trusted({ $in: scope }) }, query);
      const cases = await PoliceCaseModel.find({ _id: trusted({ $in: page.items.map((a) => a.case) }) })
        .select('caseNumber category priority status isSos')
        .lean();
      return {
        items: page.items.map((a) => {
          const c = cases.find((x) => String(x._id) === String(a.case));
          return {
            id: String(a._id),
            role: a.role,
            status: a.status,
            assignedAt: a.assignedAt.toISOString(),
            ...(a.acknowledgedAt ? { acknowledgedAt: a.acknowledgedAt.toISOString() } : {}),
            ...(a.completedAt ? { completedAt: a.completedAt.toISOString() } : {}),
            ...(a.declinedReason ? { declinedReason: a.declinedReason } : {}),
            case: c
              ? { id: String(c._id), caseNumber: c.caseNumber, category: c.category, priority: c.priority, status: c.status, isSos: c.isSos }
              : { id: String(a.case), caseNumber: '', category: 'other' as const, priority: 'medium' as const, status: 'closed' as const, isSos: false },
          };
        }),
        meta: page.meta,
      };
    },
  };
}

export type PoliceOperationsService = ReturnType<typeof createPoliceOperationsService>;
