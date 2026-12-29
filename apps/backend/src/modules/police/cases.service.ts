import { trusted, type QueryFilter, type Types } from 'mongoose';
import type { z } from 'zod';
import type { AppContext } from '../../context.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../errors/AppError.js';
import { paginate } from '../../utils/pagination.js';
import { assertStatusChanges } from '../../utils/stateMachine.js';
import { auditRequest, recordAudit } from '../audit/audit.service.js';
import { createTimeline } from '../common/timeline.service.js';
import { notifyUser } from '../notifications/notifications.service.js';
import { toStaffTimeline } from '../government/govReports.dto.js';
import { TIMELINE_TEXT } from '../reports/citizenVocabulary.js';
import { UserModel } from '../users/user.model.js';
import { AssignmentModel, type AssignmentDocument } from './assignment.model.js';
import { CaseUpdateModel } from './caseUpdate.model.js';
import { toCaseAssignment, toPoliceCase } from './cases.dto.js';
import type {
  assignBodySchema,
  caseNoteBodySchema,
  declineBodySchema,
  fieldStatusBodySchema,
  listCasesQuerySchema,
  listMyAssignmentsQuerySchema,
  reassignBodySchema,
  rejectCaseBodySchema,
  resolveBodySchema,
  revealCaseBodySchema,
  triageBodySchema,
  closeBodySchema,
} from './cases.validation.js';
import { PoliceCaseModel, type IPoliceCase, type PoliceCaseDocument } from './policeCase.model.js';
import { PoliceOfficerModel } from './policeOfficer.model.js';
import { getStationScope, includesId } from './scope.js';

type Meta = { ip?: string; userAgent?: string; requestId?: string };

const ASSIGNED_CASE_ACK_SECONDS = 5 * 60;
const FINAL_STATUSES = ['closed', 'rejected'] as const;
/**
 * Assignments that give an officer access to a case: the ones they hold or finished. An
 * officer who declined, was reassigned away, or whose assignment was cancelled loses access.
 */
const ACCESS_GRANTING_ASSIGNMENTS = ['assigned', 'acknowledged', 'completed'] as const;

/**
 * Police case workflow (ARCHITECTURE §6.2).
 *
 * Row-level scope is enforced here, in one place:
 *  - Dispatcher / Police Admin: cases of the stations on their profile.
 *  - Police Officer: only cases they have been assigned to (any assignment status).
 * A case outside the caller's scope is reported as "not found" — never "forbidden".
 *
 * The database does the heavy lifting for correctness: legal status changes (state machine),
 * "at most one active primary officer" (partial unique index) and concurrent edits
 * (optimistic concurrency) all return 409 instead of silently corrupting the case.
 */
export function createCasesService(ctx: AppContext) {
  const addTimeline = createTimeline(ctx);
  const notFound = () => new NotFoundError('Case not found', 'CASE_NOT_FOUND');

  async function loadCase(auth: AuthContext, id: string): Promise<PoliceCaseDocument> {
    const doc = await PoliceCaseModel.findById(id);
    if (!doc) throw notFound();
    if (auth.role === 'police_officer') {
      const mine = await AssignmentModel.exists({
        case: doc._id,
        officer: auth.userId,
        status: trusted({ $in: [...ACCESS_GRANTING_ASSIGNMENTS] }),
      });
      if (!mine) throw notFound();
    } else if (!includesId(await getStationScope(auth.userId), doc.station)) {
      throw notFound();
    }
    return doc;
  }

  const assertOpen = (doc: PoliceCaseDocument) => {
    if ((FINAL_STATUSES as readonly string[]).includes(doc.status)) {
      throw new ConflictError(`The case is already ${doc.status}`, 'CASE_FINAL');
    }
  };

  async function detail(doc: IPoliceCase & { _id: Types.ObjectId }) {
    const [assignments, timelineRows] = await Promise.all([
      AssignmentModel.find({ case: doc._id }).sort({ assignedAt: 1 }).lean(),
      CaseUpdateModel.find({ subjectType: 'PoliceCase', subjectId: doc._id })
        .sort({ createdAt: 1, _id: 1 })
        .lean(),
    ]);
    const officerIds = assignments.map((a) => a.officer);
    const [users, profiles] = await Promise.all([
      UserModel.find({ _id: trusted({ $in: officerIds }) })
        .select('displayName')
        .lean(),
      PoliceOfficerModel.find({ user: trusted({ $in: officerIds }) })
        .select('user badgeNumber')
        .lean(),
    ]);
    return toPoliceCase(doc, {
      assignments: assignments.map((row) =>
        toCaseAssignment(row, {
          displayName: users.find((u) => String(u._id) === String(row.officer))?.displayName ?? '',
          badgeNumber:
            profiles.find((p) => String(p.user) === String(row.officer))?.badgeNumber ?? '',
        }),
      ),
      timeline: toStaffTimeline(timelineRows),
    });
  }

  /** Checks that a user may be given a case: active police officer, at the case's station, on duty. */
  async function requireAssignableOfficer(doc: PoliceCaseDocument, officerId: string) {
    const [user, profile] = await Promise.all([
      UserModel.findById(officerId).select('role status').lean(),
      PoliceOfficerModel.findOne({ user: officerId }).select('stationIds dutyStatus').lean(),
    ]);
    if (!user || !profile || user.role !== 'police_officer' || user.status !== 'active') {
      throw new ValidationError('That user is not an active police officer', [
        {
          location: 'body',
          path: 'officerId',
          message: 'unknown officer',
          code: 'OFFICER_NOT_FOUND',
        },
      ]);
    }
    if (!includesId(profile.stationIds, doc.station)) {
      throw new ValidationError('That officer does not work at this case’s station', [
        {
          location: 'body',
          path: 'officerId',
          message: 'officer is not at this station',
          code: 'OFFICER_NOT_AT_STATION',
        },
      ]);
    }
    if (profile.dutyStatus !== 'on_duty') {
      throw new ConflictError('That officer is not on duty', 'OFFICER_NOT_AVAILABLE');
    }
  }

  async function activeAssignmentOf(
    auth: AuthContext,
    doc: PoliceCaseDocument,
  ): Promise<AssignmentDocument> {
    const assignment = await AssignmentModel.findOne({
      case: doc._id,
      officer: auth.userId,
      isActive: true,
    });
    if (!assignment) throw new ForbiddenError('You are not assigned to this case', 'NOT_ASSIGNED');
    return assignment;
  }

  const actorOf = (auth: AuthContext) => ({ id: auth.userId, role: auth.role });

  return {
    async list(auth: AuthContext, query: z.output<typeof listCasesQuerySchema>) {
      const filter: QueryFilter<IPoliceCase> = {};
      if (auth.role === 'police_officer') {
        const mine = await AssignmentModel.find({
          officer: auth.userId,
          status: trusted({ $in: [...ACCESS_GRANTING_ASSIGNMENTS] }),
        })
          .select('case')
          .lean();
        filter._id = trusted({ $in: mine.map((a) => a.case) });
      } else {
        const scope = await getStationScope(auth.userId);
        if (query.stationId && !includesId(scope, query.stationId)) {
          return {
            items: [],
            meta: {
              limit: query.limit,
              count: 0,
              hasMore: false,
              nextCursor: null,
              sortBy: query.sortBy,
              order: query.order,
            },
          };
        }
        filter.station = query.stationId ? query.stationId : trusted({ $in: scope });
      }
      if (query.status) filter.status = query.status;
      if (query.priority) filter.priority = query.priority;
      if (query.category) filter.category = query.category;
      if (query.isSos) filter.isSos = query.isSos === 'true';
      if (query.open === 'true')
        filter.status = query.status ?? trusted({ $nin: [...FINAL_STATUSES] });

      // The citizen's user id and idempotency key never leave the database in a staff list.
      const page = await paginate(PoliceCaseModel, filter, query, {
        select: { reporter: 0, idempotencyKey: 0 },
      });
      return {
        items: page.items.map((doc) => toPoliceCase(doc)),
        meta: page.meta,
      };
    },

    async get(auth: AuthContext, id: string) {
      return detail((await loadCase(auth, id)).toObject());
    },

    /** Dispatcher/admin: `new` → `under_verification`. Someone has picked the report up to check it. */
    async startVerification(auth: AuthContext, id: string, meta: Meta) {
      const doc = await loadCase(auth, id);
      assertOpen(doc);
      if (doc.status !== 'new') {
        throw new ConflictError(
          `Verification can only start on a new case (this one is ${doc.status})`,
          'INVALID_TRANSITION',
        );
      }
      doc.status = 'under_verification';
      doc.dispatcher = auth.userId;
      await doc.save();
      await addTimeline({
        subjectType: 'PoliceCase',
        subjectId: doc._id,
        type: 'status_change',
        author: actorOf(auth),
        fromStatus: 'new',
        toStatus: 'under_verification',
        note: 'Verification started',
        visibility: 'internal',
      });
      await recordAudit({
        action: 'case.start_verification',
        actor: actorOf(auth),
        target: { type: 'PoliceCase', id: doc._id },
        summary: `Started verifying case ${doc.caseNumber}`,
        request: auditRequest(meta),
      });
      return detail(doc.toObject());
    },

    /**
     * Dispatcher/admin: set priority and category. On a `new` or `under_verification` case this
     * is the VERIFY step (→ `triaged`, shown to staff as "Verified").
     */
    async triage(
      auth: AuthContext,
      id: string,
      input: z.output<typeof triageBodySchema>,
      meta: Meta,
    ) {
      const doc = await loadCase(auth, id);
      assertOpen(doc);
      const before = { priority: doc.priority, category: doc.category };
      const statusBefore = doc.status;
      if (doc.status === 'new' || doc.status === 'under_verification') doc.status = 'triaged';
      if (input.priority) doc.priority = input.priority;
      if (input.category) doc.category = input.category;
      doc.dispatcher = auth.userId;
      await doc.save();

      const changes = [
        input.priority && input.priority !== before.priority
          ? `priority ${before.priority} → ${input.priority}`
          : null,
        input.category && input.category !== before.category
          ? `category ${before.category} → ${input.category}`
          : null,
      ].filter(Boolean);
      if (doc.status !== statusBefore) {
        await addTimeline({
          subjectType: 'PoliceCase',
          subjectId: doc._id,
          type: 'status_change',
          author: actorOf(auth),
          fromStatus: statusBefore,
          toStatus: doc.status,
          note: 'Verified',
          visibility: 'internal',
        });
      }
      await addTimeline({
        subjectType: 'PoliceCase',
        subjectId: doc._id,
        type: 'priority_change',
        author: actorOf(auth),
        note: [changes.join(', ') || 'triaged', input.note].filter(Boolean).join(' — '),
        visibility: 'internal',
      });
      await recordAudit({
        action: 'case.triage',
        actor: actorOf(auth),
        target: { type: 'PoliceCase', id: doc._id },
        summary: `${doc.status !== statusBefore ? 'Verified' : 'Triaged'} case ${doc.caseNumber}${changes.length ? ` (${changes.join(', ')})` : ''}`,
        request: auditRequest(meta),
      });
      return detail(doc.toObject());
    },

    async assign(
      auth: AuthContext,
      id: string,
      input: z.output<typeof assignBodySchema>,
      meta: Meta,
    ) {
      const doc = await loadCase(auth, id);
      assertOpen(doc);
      const primary = input.role === 'primary';

      // Verify before dispatch: only an SOS may skip verification (life-threatening, act now).
      if (primary && (doc.status === 'under_verification' || (doc.status === 'new' && !doc.isSos))) {
        throw new ConflictError(
          'Verify the case before assigning an officer (only SOS cases may be assigned unverified)',
          'VERIFY_FIRST',
        );
      }
      if (primary && !['new', 'triaged'].includes(doc.status)) {
        throw new ConflictError(
          doc.status === 'assigned' ||
            doc.status === 'acknowledged' ||
            doc.status === 'en_route' ||
            doc.status === 'on_scene'
            ? 'The case already has a primary officer; use reassign'
            : `A case in status "${doc.status}" cannot be assigned`,
          'ALREADY_ASSIGNED',
        );
      }
      if (!primary && !['assigned', 'acknowledged', 'en_route', 'on_scene'].includes(doc.status)) {
        throw new ConflictError(
          'Assign a primary officer before adding support',
          'NO_PRIMARY_OFFICER',
        );
      }
      await requireAssignableOfficer(doc, input.officerId);

      let assignment: AssignmentDocument;
      try {
        assignment = await AssignmentModel.create({
          case: doc._id,
          officer: input.officerId,
          station: doc.station,
          role: input.role,
          assignedBy: auth.userId,
        });
      } catch (error) {
        if ((error as { code?: number }).code === 11000) {
          throw new ConflictError(
            'The case already has an active primary officer, or this officer is already on it',
            'ALREADY_ASSIGNED',
          );
        }
        throw error;
      }

      if (primary) {
        const previousStatus = doc.status;
        try {
          doc.status = 'assigned';
          doc.dispatcher = auth.userId;
          doc.ackDeadlineAt = new Date(ctx.now().getTime() + ASSIGNED_CASE_ACK_SECONDS * 1000);
          await doc.save();
        } catch (error) {
          // Someone changed the case first: undo the assignment so nothing is left half-done.
          await AssignmentModel.updateOne(
            { _id: assignment._id },
            { $set: { status: 'cancelled', isActive: false } },
          );
          throw error;
        }
        await addTimeline({
          subjectType: 'PoliceCase',
          subjectId: doc._id,
          type: 'status_change',
          author: actorOf(auth),
          fromStatus: previousStatus,
          toStatus: 'assigned',
          note: TIMELINE_TEXT.responderAssigned,
          visibility: 'reporter',
        });
      }
      await addTimeline({
        subjectType: 'PoliceCase',
        subjectId: doc._id,
        type: 'assignment',
        author: actorOf(auth),
        note: `Assigned an officer as ${input.role}`,
        visibility: 'internal',
      });
      await notifyUser({
        user: assignment.officer,
        type: 'case_assigned',
        title: 'New assignment',
        body: `Case ${doc.caseNumber} has been assigned to you.`,
        priority: doc.isSos || doc.priority === 'critical' ? 'high' : 'normal',
        related: { model: 'PoliceCase', id: doc._id },
      });
      await recordAudit({
        action: 'case.assign',
        actor: actorOf(auth),
        target: { type: 'PoliceCase', id: doc._id },
        summary: `Assigned an officer to case ${doc.caseNumber} as ${input.role}`,
        request: auditRequest(meta),
      });
      return detail(doc.toObject());
    },

    async reassign(
      auth: AuthContext,
      id: string,
      input: z.output<typeof reassignBodySchema>,
      meta: Meta,
    ) {
      const doc = await loadCase(auth, id);
      if (!['assigned', 'acknowledged', 'en_route', 'on_scene'].includes(doc.status)) {
        throw new ConflictError(
          'Only a case that is currently assigned can be reassigned',
          'REASSIGN_NOT_ALLOWED',
        );
      }
      const current = await AssignmentModel.findOne({
        case: doc._id,
        role: 'primary',
        isActive: true,
      });
      if (!current)
        throw new ConflictError('The case has no active primary officer', 'NO_PRIMARY_OFFICER');
      if (String(current.officer) === input.officerId)
        throw new ConflictError('That officer already has the case', 'SAME_OFFICER');
      await requireAssignableOfficer(doc, input.officerId); // validate BEFORE touching the current assignment

      const previousStatus = current.status;
      const caseStatusBefore = doc.status;
      current.status = 'reassigned';
      await current.save();
      let replacement: AssignmentDocument | undefined;
      try {
        replacement = await AssignmentModel.create({
          case: doc._id,
          officer: input.officerId,
          station: doc.station,
          role: 'primary',
          assignedBy: auth.userId,
        });
        doc.status = 'assigned';
        doc.ackDeadlineAt = new Date(ctx.now().getTime() + ASSIGNED_CASE_ACK_SECONDS * 1000);
        await doc.save();
      } catch (error) {
        // Undo exactly what this call did: cancel the new row, reinstate the old one.
        if (replacement)
          await AssignmentModel.updateOne(
            { _id: replacement._id },
            { $set: { status: 'cancelled', isActive: false } },
          );
        await AssignmentModel.updateOne(
          { _id: current._id },
          { $set: { status: previousStatus, isActive: true } },
        );
        throw error;
      }

      await addTimeline({
        subjectType: 'PoliceCase',
        subjectId: doc._id,
        type: 'assignment',
        author: actorOf(auth),
        note: `Reassigned: ${input.reason}`,
        visibility: 'internal',
      });
      await addTimeline({
        subjectType: 'PoliceCase',
        subjectId: doc._id,
        type: 'status_change',
        author: actorOf(auth),
        fromStatus: caseStatusBefore,
        toStatus: 'assigned',
        note: TIMELINE_TEXT.responderAssigned,
        visibility: 'reporter',
      });
      await Promise.all([
        notifyUser({
          user: replacement.officer,
          type: 'case_assigned',
          title: 'New assignment',
          body: `Case ${doc.caseNumber} has been assigned to you.`,
          priority: doc.isSos ? 'high' : 'normal',
          related: { model: 'PoliceCase', id: doc._id },
        }),
        notifyUser({
          user: current.officer,
          type: 'case_update',
          title: 'Assignment removed',
          body: `Case ${doc.caseNumber} was reassigned to another officer.`,
          related: { model: 'PoliceCase', id: doc._id },
        }),
      ]);
      await recordAudit({
        action: 'case.reassign',
        actor: actorOf(auth),
        target: { type: 'PoliceCase', id: doc._id },
        summary: `Reassigned case ${doc.caseNumber}: ${input.reason.slice(0, 200)}`,
        request: auditRequest(meta),
      });
      return detail(doc.toObject());
    },

    /** Dispatcher/admin: the case cannot be acted on (duplicate, false report, out of scope). */
    async reject(
      auth: AuthContext,
      id: string,
      input: z.output<typeof rejectCaseBodySchema>,
      meta: Meta,
    ) {
      const doc = await loadCase(auth, id);
      const from = doc.status;
      assertStatusChanges(from, 'rejected', 'The case');
      doc.status = 'rejected';
      doc.dispatcher = auth.userId;
      await doc.save();
      await addTimeline({
        subjectType: 'PoliceCase',
        subjectId: doc._id,
        type: 'status_change',
        author: actorOf(auth),
        fromStatus: from,
        toStatus: 'rejected',
        note: TIMELINE_TEXT.caseNotAccepted(input.reason),
        visibility: 'reporter',
      });
      if (doc.reporter)
        await notifyUser({
          user: doc.reporter,
          type: 'case_update',
          title: 'Report update',
          body: 'Your report could not be acted on. Open the app for the reason.',
          related: { model: 'PoliceCase', id: doc._id },
        });
      await recordAudit({
        action: 'case.reject',
        actor: actorOf(auth),
        target: { type: 'PoliceCase', id: doc._id },
        summary: `Rejected case ${doc.caseNumber}`,
        request: auditRequest(meta),
      });
      return detail(doc.toObject());
    },

    /** Officer: accept the assignment. */
    async acknowledge(auth: AuthContext, id: string, meta: Meta) {
      const doc = await loadCase(auth, id);
      const assignment = await activeAssignmentOf(auth, doc);
      if (assignment.status !== 'assigned')
        throw new ConflictError('The assignment was already acknowledged', 'ALREADY_ACKNOWLEDGED');
      assignment.status = 'acknowledged';
      await assignment.save();
      if (assignment.role === 'primary') {
        doc.status = 'acknowledged';
        doc.ackDeadlineAt = undefined;
        await doc.save();
      }
      await addTimeline({
        subjectType: 'PoliceCase',
        subjectId: doc._id,
        type: 'assignment',
        author: actorOf(auth),
        note: 'Officer acknowledged the assignment',
        visibility: 'internal',
      });
      await recordAudit({
        action: 'case.acknowledge',
        actor: actorOf(auth),
        target: { type: 'PoliceCase', id: doc._id },
        summary: `Officer acknowledged ${assignment.role} assignment on case ${doc.caseNumber}`,
        request: auditRequest(meta),
      });
      return detail(doc.toObject());
    },

    /** Officer: hand an unacknowledged assignment back to the dispatcher. */
    async decline(
      auth: AuthContext,
      id: string,
      input: z.output<typeof declineBodySchema>,
      meta: Meta,
    ) {
      const doc = await loadCase(auth, id);
      const assignment = await activeAssignmentOf(auth, doc);
      if (assignment.status !== 'assigned') {
        throw new ConflictError(
          'Only an assignment you have not acknowledged can be declined; ask the dispatcher to reassign',
          'CANNOT_DECLINE',
        );
      }
      assignment.status = 'declined';
      assignment.declinedReason = input.reason;
      await assignment.save();
      if (assignment.role === 'primary') {
        doc.status = 'triaged';
        await doc.save();
      }
      await addTimeline({
        subjectType: 'PoliceCase',
        subjectId: doc._id,
        type: 'assignment',
        author: actorOf(auth),
        note: `Officer declined: ${input.reason}`,
        visibility: 'internal',
      });
      if (doc.dispatcher)
        await notifyUser({
          user: doc.dispatcher,
          type: 'case_update',
          title: 'Assignment declined',
          body: `An officer declined case ${doc.caseNumber}. It needs a new assignment.`,
          priority: 'high',
          related: { model: 'PoliceCase', id: doc._id },
        });
      await recordAudit({
        action: 'case.decline',
        actor: actorOf(auth),
        target: { type: 'PoliceCase', id: doc._id },
        summary: `Officer declined case ${doc.caseNumber}`,
        request: auditRequest(meta),
      });
      return detail(doc.toObject());
    },

    /** Primary officer: on the way / on scene. */
    async fieldStatus(
      auth: AuthContext,
      id: string,
      input: z.output<typeof fieldStatusBodySchema>,
      meta: Meta,
    ) {
      const doc = await loadCase(auth, id);
      const assignment = await activeAssignmentOf(auth, doc);
      if (assignment.role !== 'primary')
        throw new ForbiddenError('Only the primary officer updates the case status', 'NOT_PRIMARY');
      if (assignment.status !== 'acknowledged')
        throw new ConflictError('Acknowledge the assignment first', 'ACKNOWLEDGE_FIRST');
      const from = doc.status;
      assertStatusChanges(from, input.status, 'The case');
      doc.status = input.status;
      await doc.save();
      const message =
        input.status === 'en_route'
          ? TIMELINE_TEXT.responderOnTheWay
          : TIMELINE_TEXT.responderOnScene;
      await addTimeline({
        subjectType: 'PoliceCase',
        subjectId: doc._id,
        type: 'status_change',
        author: actorOf(auth),
        fromStatus: from,
        toStatus: input.status,
        note: message,
        visibility: 'reporter',
      });
      if (input.note)
        await addTimeline({
          subjectType: 'PoliceCase',
          subjectId: doc._id,
          type: 'note',
          author: actorOf(auth),
          note: input.note,
          visibility: 'internal',
        });
      if (doc.reporter)
        await notifyUser({
          user: doc.reporter,
          type: 'case_update',
          title: 'Report update',
          body: message,
          related: { model: 'PoliceCase', id: doc._id },
        });
      await recordAudit({
        action: 'case.field_status',
        actor: actorOf(auth),
        target: { type: 'PoliceCase', id: doc._id },
        summary: `Case ${doc.caseNumber}: ${from} → ${input.status}`,
        request: auditRequest(meta),
      });
      return detail(doc.toObject());
    },

    /** Primary officer: finish the work on scene. */
    async resolve(
      auth: AuthContext,
      id: string,
      input: z.output<typeof resolveBodySchema>,
      meta: Meta,
    ) {
      const doc = await loadCase(auth, id);
      const assignment = await activeAssignmentOf(auth, doc);
      if (assignment.role !== 'primary')
        throw new ForbiddenError('Only the primary officer resolves the case', 'NOT_PRIMARY');
      const from = doc.status;
      assertStatusChanges(from, 'resolved', 'The case');
      doc.status = 'resolved';
      doc.outcomeCode = input.outcomeCode;
      doc.resolvedAt = ctx.now();
      await doc.save();
      assignment.status = 'completed';
      await assignment.save();
      await addTimeline({
        subjectType: 'PoliceCase',
        subjectId: doc._id,
        type: 'status_change',
        author: actorOf(auth),
        fromStatus: from,
        toStatus: 'resolved',
        note: TIMELINE_TEXT.resolved,
        visibility: 'reporter',
      });
      if (input.note)
        await addTimeline({
          subjectType: 'PoliceCase',
          subjectId: doc._id,
          type: 'note',
          author: actorOf(auth),
          note: input.note,
          visibility: 'internal',
        });
      if (doc.reporter)
        await notifyUser({
          user: doc.reporter,
          type: 'case_update',
          title: 'Report update',
          body: TIMELINE_TEXT.resolved,
          related: { model: 'PoliceCase', id: doc._id },
        });
      await recordAudit({
        action: 'case.resolve',
        actor: actorOf(auth),
        target: { type: 'PoliceCase', id: doc._id },
        summary: `Resolved case ${doc.caseNumber} (${input.outcomeCode})`,
        request: auditRequest(meta),
      });
      return detail(doc.toObject());
    },

    /** Dispatcher/admin: review the resolution and close. */
    async close(
      auth: AuthContext,
      id: string,
      input: z.output<typeof closeBodySchema>,
      meta: Meta,
    ) {
      const doc = await loadCase(auth, id);
      const from = doc.status;
      assertStatusChanges(from, 'closed', 'The case');
      doc.status = 'closed';
      doc.closedBy = auth.userId;
      doc.closedAt = ctx.now();
      await doc.save();
      await AssignmentModel.updateMany(
        { case: doc._id, isActive: true },
        { $set: { status: 'completed', isActive: false, completedAt: ctx.now() } },
      );
      await addTimeline({
        subjectType: 'PoliceCase',
        subjectId: doc._id,
        type: 'status_change',
        author: actorOf(auth),
        fromStatus: from,
        toStatus: 'closed',
        note: TIMELINE_TEXT.closed,
        visibility: 'reporter',
      });
      if (input.note)
        await addTimeline({
          subjectType: 'PoliceCase',
          subjectId: doc._id,
          type: 'note',
          author: actorOf(auth),
          note: input.note,
          visibility: 'internal',
        });
      if (doc.reporter)
        await notifyUser({
          user: doc.reporter,
          type: 'case_update',
          title: 'Report update',
          body: TIMELINE_TEXT.closed,
          related: { model: 'PoliceCase', id: doc._id },
        });
      await recordAudit({
        action: 'case.close',
        actor: actorOf(auth),
        target: { type: 'PoliceCase', id: doc._id },
        summary: `Closed case ${doc.caseNumber}`,
        request: auditRequest(meta),
      });
      return detail(doc.toObject());
    },

    async addNote(auth: AuthContext, id: string, input: z.output<typeof caseNoteBodySchema>) {
      const doc = await loadCase(auth, id);
      assertOpen(doc);
      if (input.visibility === 'reporter' && auth.role === 'police_officer') {
        throw new ForbiddenError(
          'Only dispatchers and admins can write text the citizen will see',
          'VISIBILITY_NOT_ALLOWED',
        );
      }
      await addTimeline({
        subjectType: 'PoliceCase',
        subjectId: doc._id,
        type: 'note',
        author: actorOf(auth),
        note: input.text,
        visibility: input.visibility,
      });
      return detail(doc.toObject());
    },

    /** Audited, justified access to the reporter's contact details; the reporter is told. */
    async revealReporter(
      auth: AuthContext,
      id: string,
      input: z.output<typeof revealCaseBodySchema>,
      meta: Meta,
    ) {
      const doc = await loadCase(auth, id);
      if (!doc.reporter)
        throw new NotFoundError('This case has no citizen reporter', 'NO_REPORTER');
      if (auth.role === 'police_officer') await activeAssignmentOf(auth, doc); // officers: only while actively assigned
      const reporter = await UserModel.findById(doc.reporter)
        .select('displayName phone email language')
        .lean();
      if (!reporter) throw new NotFoundError('The reporter no longer exists', 'REPORTER_NOT_FOUND');
      await recordAudit({
        action: 'case.reveal_reporter',
        actor: actorOf(auth),
        target: { type: 'PoliceCase', id: doc._id },
        summary: `Revealed reporter contact for case ${doc.caseNumber}. Reason: ${input.reason.slice(0, 250)}`,
        request: auditRequest(meta),
      });
      await notifyUser({
        user: doc.reporter,
        type: 'system',
        title: 'Contact details accessed',
        body: 'The police accessed your contact details in connection with your report.',
        related: { model: 'PoliceCase', id: doc._id },
      });
      return {
        displayName: reporter.displayName,
        ...(reporter.phone ? { phone: reporter.phone } : {}),
        ...(reporter.email ? { email: reporter.email } : {}),
        language: reporter.language,
      };
    },

    async myAssignments(auth: AuthContext, query: z.output<typeof listMyAssignmentsQuerySchema>) {
      const page = await paginate(AssignmentModel, { officer: auth.userId, isActive: true }, query);
      const cases = await PoliceCaseModel.find({
        _id: trusted({ $in: page.items.map((a) => a.case) }),
      })
        .select('-reporter -idempotencyKey')
        .lean();
      const items = page.items.flatMap((row) => {
        const found = cases.find((c) => String(c._id) === String(row.case));
        return found
          ? [
              {
                assignment: toCaseAssignment(row),
                case: toPoliceCase(found),
              },
            ]
          : [];
      });
      return { items, meta: page.meta };
    },
  };
}

export type CasesService = ReturnType<typeof createCasesService>;
