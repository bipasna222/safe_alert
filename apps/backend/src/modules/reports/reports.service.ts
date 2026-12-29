import { trusted, type QueryFilter, type Types } from 'mongoose';
import type { z } from 'zod';
import type { AppContext } from '../../context.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { ConflictError, NotFoundError } from '../../errors/AppError.js';
import { paginate } from '../../utils/pagination.js';
import type { IncidentLocationInput } from '../../utils/validation.js';
import { createTimeline } from '../common/timeline.service.js';
import { CaseUpdateModel } from '../police/caseUpdate.model.js';
import { PoliceCaseModel, type IPoliceCase } from '../police/policeCase.model.js';
import { routeToStation } from '../police/routing.service.js';
import { UserModel } from '../users/user.model.js';
import {
  CITIZEN_CASE_STATUS,
  CITIZEN_DISASTER_STATUS,
  TIMELINE_TEXT,
  rawStatusesFor,
} from './citizenVocabulary.js';
import { DisasterReportModel, type IDisasterReport } from './disasterReport.model.js';
import {
  toCitizenDisasterReport,
  toCitizenPoliceReport,
  toCitizenTimeline,
} from './reports.dto.js';
import type {
  createDisasterReportBodySchema,
  createPoliceReportBodySchema,
  listMyDisasterReportsQuerySchema,
  listMyPoliceReportsQuerySchema,
  respondBodySchema,
  sosBodySchema,
} from './reports.validation.js';

const SOS_ACK_SECONDS = 60;
const CASE_ACK_SECONDS = 15 * 60;

const isDuplicateKey = (error: unknown): boolean =>
  (error as { code?: number } | null)?.code === 11000;

const pointFrom = (location: IncidentLocationInput) => ({
  incidentLocation: {
    type: 'Point' as const,
    coordinates: [location.longitude, location.latitude] as [number, number],
  },
  ...(location.accuracyMeters === undefined ? {} : { accuracyMeters: location.accuracyMeters }),
  locationSource: location.source,
  ...(location.address ? { address: location.address } : {}),
});

/**
 * Citizen reporting: create, list own, read own with timeline, cancel, respond.
 * Every read is scoped to `reporter = caller`; a report that belongs to somebody else is
 * indistinguishable from one that does not exist.
 */
export function createReportsService(ctx: AppContext) {
  const addTimeline = createTimeline(ctx);

  async function pseudonymOf(userId: Types.ObjectId): Promise<string> {
    const user = await UserModel.findById(userId).select('pseudonym').lean();
    if (!user?.pseudonym) throw new NotFoundError('Account not found', 'USER_NOT_FOUND');
    return user.pseudonym;
  }

  async function ownTimeline(
    subjectType: 'DisasterReport' | 'PoliceCase',
    id: Types.ObjectId,
    mapStatus: (raw: string) => string | undefined,
  ) {
    const rows = await CaseUpdateModel.find({ subjectType, subjectId: id, visibility: 'reporter' })
      .sort({ createdAt: 1, _id: 1 })
      .lean();
    return toCitizenTimeline(rows, mapStatus);
  }

  const mapDisaster = (raw: string) =>
    CITIZEN_DISASTER_STATUS[raw as keyof typeof CITIZEN_DISASTER_STATUS];
  const mapCase = (raw: string) => CITIZEN_CASE_STATUS[raw as keyof typeof CITIZEN_CASE_STATUS];

  async function createCase(
    auth: AuthContext,
    input: {
      category: IPoliceCase['category'];
      description: string;
      location: IncidentLocationInput;
      media: z.output<typeof createPoliceReportBodySchema>['media'];
    },
    options: { sos: boolean; idempotencyKey?: string | undefined },
  ) {
    const pseudonym = await pseudonymOf(auth.userId);
    const geometry = pointFrom(input.location);
    const { station } = await routeToStation(geometry.incidentLocation);
    const deadline = new Date(
      ctx.now().getTime() + (options.sos ? SOS_ACK_SECONDS : CASE_ACK_SECONDS) * 1000,
    );

    try {
      const created = await PoliceCaseModel.create({
        station,
        source: options.sos ? 'sos' : 'citizen_report',
        category: input.category,
        isSos: options.sos,
        reporter: auth.userId,
        reporterPseudonym: pseudonym,
        description: input.description,
        ...geometry,
        media: input.media,
        ackDeadlineAt: deadline,
        ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
      });
      await addTimeline({
        subjectType: 'PoliceCase',
        subjectId: created._id,
        type: 'system',
        toStatus: 'new',
        note: options.sos ? TIMELINE_TEXT.sosReceived : TIMELINE_TEXT.caseReceived,
        visibility: 'reporter',
      });
      return { report: toCitizenPoliceReport(created.toObject()), replayed: false };
    } catch (error) {
      if (isDuplicateKey(error) && options.idempotencyKey) {
        const existing = await PoliceCaseModel.findOne({
          reporter: auth.userId,
          idempotencyKey: options.idempotencyKey,
        }).lean();
        if (existing) return { report: toCitizenPoliceReport(existing), replayed: true };
      }
      throw error;
    }
  }

  return {
    async createDisaster(
      auth: AuthContext,
      input: z.output<typeof createDisasterReportBodySchema>,
      idempotencyKey?: string,
    ) {
      const pseudonym = await pseudonymOf(auth.userId);
      try {
        const created = await DisasterReportModel.create({
          reporter: auth.userId,
          reporterPseudonym: pseudonym,
          category: input.category,
          description: input.description,
          ...(input.selfSeverity ? { selfSeverity: input.selfSeverity } : {}),
          ...pointFrom(input.location),
          media: input.media,
          ...(idempotencyKey ? { idempotencyKey } : {}),
        });
        await addTimeline({
          subjectType: 'DisasterReport',
          subjectId: created._id,
          type: 'system',
          toStatus: 'submitted',
          note: TIMELINE_TEXT.disasterReceived,
          visibility: 'reporter',
        });
        return { report: toCitizenDisasterReport(created.toObject()), replayed: false };
      } catch (error) {
        if (isDuplicateKey(error) && idempotencyKey) {
          const existing = await DisasterReportModel.findOne({
            reporter: auth.userId,
            idempotencyKey,
          }).lean();
          if (existing) return { report: toCitizenDisasterReport(existing), replayed: true };
        }
        throw error;
      }
    },

    createPolice(
      auth: AuthContext,
      input: z.output<typeof createPoliceReportBodySchema>,
      idempotencyKey?: string,
    ) {
      return createCase(auth, input, { sos: false, idempotencyKey });
    },

    /** One-tap SOS: a location is enough; the case is created as critical priority. */
    createSos(auth: AuthContext, input: z.output<typeof sosBodySchema>, idempotencyKey?: string) {
      return createCase(
        auth,
        {
          category: 'other',
          description: input.description ?? 'SOS emergency alert',
          location: input.location,
          media: input.media,
        },
        { sos: true, idempotencyKey },
      );
    },

    async listDisaster(
      auth: AuthContext,
      query: z.output<typeof listMyDisasterReportsQuerySchema>,
    ) {
      const filter: QueryFilter<IDisasterReport> = { reporter: auth.userId };
      if (query.category) filter.category = query.category;
      if (query.status)
        filter.status = trusted({ $in: rawStatusesFor(CITIZEN_DISASTER_STATUS, query.status) });
      const page = await paginate(DisasterReportModel, filter, query);
      return { items: page.items.map((doc) => toCitizenDisasterReport(doc)), meta: page.meta };
    },

    async listPolice(auth: AuthContext, query: z.output<typeof listMyPoliceReportsQuerySchema>) {
      const filter: QueryFilter<IPoliceCase> = { reporter: auth.userId };
      if (query.category) filter.category = query.category;
      if (query.status)
        filter.status = trusted({ $in: rawStatusesFor(CITIZEN_CASE_STATUS, query.status) });
      const page = await paginate(PoliceCaseModel, filter, query);
      return { items: page.items.map((doc) => toCitizenPoliceReport(doc)), meta: page.meta };
    },

    async getDisaster(auth: AuthContext, id: string) {
      const doc = await DisasterReportModel.findOne({ _id: id, reporter: auth.userId }).lean();
      if (!doc) throw new NotFoundError('Report not found', 'REPORT_NOT_FOUND');
      return toCitizenDisasterReport(
        doc,
        await ownTimeline('DisasterReport', doc._id, mapDisaster),
      );
    },

    async getPolice(auth: AuthContext, id: string) {
      const doc = await PoliceCaseModel.findOne({ _id: id, reporter: auth.userId }).lean();
      if (!doc) throw new NotFoundError('Report not found', 'REPORT_NOT_FOUND');
      return toCitizenPoliceReport(doc, await ownTimeline('PoliceCase', doc._id, mapCase));
    },

    async cancelDisaster(auth: AuthContext, id: string) {
      const doc = await DisasterReportModel.findOne({ _id: id, reporter: auth.userId });
      if (!doc) throw new NotFoundError('Report not found', 'REPORT_NOT_FOUND');
      if (doc.status !== 'submitted' && doc.status !== 'needs_info') {
        throw new ConflictError(
          'A report can only be cancelled before an official starts reviewing it',
          'REPORT_NOT_CANCELLABLE',
        );
      }
      const from = doc.status;
      doc.status = 'cancelled';
      await doc.save();
      await addTimeline({
        subjectType: 'DisasterReport',
        subjectId: doc._id,
        type: 'status_change',
        fromStatus: from,
        toStatus: 'cancelled',
        note: TIMELINE_TEXT.cancelled,
        author: { id: auth.userId, role: 'citizen' },
        visibility: 'reporter',
      });
      return toCitizenDisasterReport(doc.toObject());
    },

    /** The citizen answers an official's request for more information. */
    async respondDisaster(
      auth: AuthContext,
      id: string,
      input: z.output<typeof respondBodySchema>,
    ) {
      const doc = await DisasterReportModel.findOne({ _id: id, reporter: auth.userId });
      if (!doc) throw new NotFoundError('Report not found', 'REPORT_NOT_FOUND');
      if (doc.status !== 'needs_info') {
        throw new ConflictError(
          'No information has been requested for this report',
          'NO_INFORMATION_REQUESTED',
        );
      }
      doc.status = 'under_review';
      await doc.save();
      await addTimeline({
        subjectType: 'DisasterReport',
        subjectId: doc._id,
        type: 'note',
        fromStatus: 'needs_info',
        toStatus: 'under_review',
        note: input.message,
        author: { id: auth.userId, role: 'citizen' },
        visibility: 'reporter',
      });
      return toCitizenDisasterReport(doc.toObject());
    },
  };
}

export type ReportsService = ReturnType<typeof createReportsService>;
