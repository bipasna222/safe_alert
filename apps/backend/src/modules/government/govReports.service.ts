import { trusted, type QueryFilter } from 'mongoose';
import type { z } from 'zod';
import type { AppContext } from '../../context.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { NotFoundError, ValidationError } from '../../errors/AppError.js';
import { paginate } from '../../utils/pagination.js';
import { assertStatusChanges } from '../../utils/stateMachine.js';
import { auditRequest, recordAudit } from '../audit/audit.service.js';
import { createTimeline } from '../common/timeline.service.js';
import { notifyUser } from '../notifications/notifications.service.js';
import { CaseUpdateModel } from '../police/caseUpdate.model.js';
import { TIMELINE_TEXT } from '../reports/citizenVocabulary.js';
import {
  DisasterReportModel,
  type DisasterReportDocument,
  type DisasterReportStatus,
  type IDisasterReport,
} from '../reports/disasterReport.model.js';
import { UserModel } from '../users/user.model.js';
import { toGovReport, toStaffTimeline } from './govReports.dto.js';
import type {
  duplicateBodySchema,
  listGovReportsQuerySchema,
  rejectBodySchema,
  requestInfoBodySchema,
  revealBodySchema,
  resolveReportBodySchema,
  verifyBodySchema,
} from './govReports.validation.js';

type Meta = { ip?: string; userAgent?: string; requestId?: string };

interface Transition {
  to: DisasterReportStatus;
  apply?: (doc: DisasterReportDocument) => void;
  /** Shown to the reporter in their timeline. */
  citizenMessage: string;
  /** Staff-only note stored next to the status change. */
  internalNote?: string | undefined;
  /** Short push/inbox text. Must hold no personal or case details. */
  notification?: { title: string; body: string };
  auditAction?: string;
  auditSummary?: string;
}

/**
 * Government verification workflow (SRS §6.1). Verifying a report means "an official judged it
 * credible". It does NOT create an affected area or an alert: those are separate, polygon-based,
 * two-person actions.
 */
export function createGovReportsService(ctx: AppContext) {
  const addTimeline = createTimeline(ctx);

  async function load(id: string): Promise<DisasterReportDocument> {
    const doc = await DisasterReportModel.findById(id);
    if (!doc) throw new NotFoundError('Report not found', 'REPORT_NOT_FOUND');
    return doc;
  }

  async function transition(
    auth: AuthContext,
    id: string,
    meta: Meta,
    build: (doc: DisasterReportDocument) => Transition | Promise<Transition>,
  ) {
    const doc = await load(id);
    const from = doc.status;
    const step = await build(doc);
    assertStatusChanges(from, step.to, 'The report');

    doc.status = step.to;
    step.apply?.(doc);
    doc.reviewedBy = auth.userId;
    doc.reviewedAt = ctx.now();
    await doc.save(); // illegal jumps → 409 INVALID_TRANSITION; stale edits → 409 CONFLICT_STATE

    const actor = { id: auth.userId, role: auth.role };
    await addTimeline({
      subjectType: 'DisasterReport',
      subjectId: doc._id,
      type: 'status_change',
      author: actor,
      fromStatus: from,
      toStatus: step.to,
      note: step.citizenMessage,
      visibility: 'reporter',
    });
    if (step.internalNote) {
      await addTimeline({
        subjectType: 'DisasterReport',
        subjectId: doc._id,
        type: 'note',
        author: actor,
        note: step.internalNote,
        visibility: 'internal',
      });
    }
    if (step.notification) {
      await notifyUser({
        user: doc.reporter,
        type: 'report_status',
        title: step.notification.title,
        body: step.notification.body,
        related: { model: 'DisasterReport', id: doc._id },
      });
    }
    if (step.auditAction) {
      await recordAudit({
        action: step.auditAction,
        actor,
        target: { type: 'DisasterReport', id: doc._id },
        summary: step.auditSummary ?? `Moved report from ${from} to ${step.to}`,
        request: auditRequest(meta),
      });
    }
    return toGovReport(doc.toObject());
  }

  return {
    async list(query: z.output<typeof listGovReportsQuerySchema>) {
      const filter: QueryFilter<IDisasterReport> = {};
      if (query.status) filter.status = query.status;
      if (query.category) filter.category = query.category;
      if (query.from || query.to) {
        filter.createdAt = trusted({
          ...(query.from ? { $gte: query.from } : {}),
          ...(query.to ? { $lt: query.to } : {}),
        });
      }
      // `reporter` (the citizen's user id) is excluded from every staff payload.
      const page = await paginate(DisasterReportModel, filter, query, {
        select: { reporter: 0, idempotencyKey: 0 },
      });
      return {
        items: page.items.map((doc) => toGovReport(doc)),
        meta: page.meta,
      };
    },

    async get(id: string) {
      const doc = await DisasterReportModel.findById(id).select('-reporter -idempotencyKey').lean();
      if (!doc) throw new NotFoundError('Report not found', 'REPORT_NOT_FOUND');
      const rows = await CaseUpdateModel.find({ subjectType: 'DisasterReport', subjectId: doc._id })
        .sort({ createdAt: 1, _id: 1 })
        .lean();
      return toGovReport(doc, toStaffTimeline(rows));
    },

    startReview: (auth: AuthContext, id: string, meta: Meta) =>
      transition(auth, id, meta, () => ({
        to: 'under_review',
        citizenMessage: TIMELINE_TEXT.underReview,
      })),

    /** `verified` → `resolved`: the incident is over / handled. Tells the reporter. */
    resolve: (
      auth: AuthContext,
      id: string,
      input: z.output<typeof resolveReportBodySchema>,
      meta: Meta,
    ) =>
      transition(auth, id, meta, () => ({
        to: 'resolved',
        apply: (d) => {
          if (input.note) d.reviewNote = input.note;
        },
        citizenMessage: TIMELINE_TEXT.disasterResolved,
        internalNote: input.note,
        notification: { title: 'Report update', body: TIMELINE_TEXT.disasterResolved },
        auditAction: 'report.resolve',
        auditSummary: 'Marked incident as resolved',
      })),

    verify: (auth: AuthContext, id: string, input: z.output<typeof verifyBodySchema>, meta: Meta) =>
      transition(auth, id, meta, (doc) => ({
        to: 'verified',
        apply: (d) => {
          if (input.note) d.reviewNote = input.note;
        },
        citizenMessage: TIMELINE_TEXT.verified,
        internalNote: input.note,
        notification: {
          title: 'Report update',
          body: 'Your disaster report was verified by an official.',
        },
        auditAction: 'report.verify',
        auditSummary: `Verified ${doc.category} report`,
      })),

    reject: (auth: AuthContext, id: string, input: z.output<typeof rejectBodySchema>, meta: Meta) =>
      transition(auth, id, meta, () => ({
        to: 'rejected',
        apply: (d) => {
          d.rejectionReason = input.reason;
        },
        citizenMessage: TIMELINE_TEXT.notAccepted(input.reason),
        notification: {
          title: 'Report update',
          body: 'Your disaster report could not be accepted. Open the app for the reason.',
        },
        auditAction: 'report.reject',
        auditSummary: 'Rejected report',
      })),

    requestInfo: (
      auth: AuthContext,
      id: string,
      input: z.output<typeof requestInfoBodySchema>,
      meta: Meta,
    ) =>
      transition(auth, id, meta, () => ({
        to: 'needs_info',
        apply: (d) => {
          d.reviewNote = input.message;
        },
        citizenMessage: TIMELINE_TEXT.needsInfo(input.message),
        notification: {
          title: 'More information needed',
          body: 'An official needs more information about your report.',
        },
        auditAction: 'report.request_info',
        auditSummary: 'Requested more information from the reporter',
      })),

    markDuplicate: (
      auth: AuthContext,
      id: string,
      input: z.output<typeof duplicateBodySchema>,
      meta: Meta,
    ) =>
      transition(auth, id, meta, async () => {
        if (input.duplicateOf === id) {
          throw new ValidationError('A report cannot be a duplicate of itself', [
            {
              location: 'body',
              path: 'duplicateOf',
              message: 'must differ from the report',
              code: 'custom',
            },
          ]);
        }
        const original = await DisasterReportModel.exists({ _id: input.duplicateOf });
        if (!original)
          throw new NotFoundError('The report this duplicates does not exist', 'REPORT_NOT_FOUND');
        return {
          to: 'duplicate',
          apply: (d) => {
            d.duplicateOf = original._id;
          },
          citizenMessage: TIMELINE_TEXT.merged,
          internalNote: input.note,
          notification: {
            title: 'Report update',
            body: 'Your report was merged with an existing report of the same incident.',
          },
          auditAction: 'report.mark_duplicate',
          auditSummary: 'Marked report as duplicate',
        };
      }),

    /**
     * The ONE way government staff can obtain a reporter's contact details: Government Admin,
     * with a written justification, audited, and the reporter is told.
     */
    async revealReporter(
      auth: AuthContext,
      id: string,
      input: z.output<typeof revealBodySchema>,
      meta: Meta,
    ) {
      const report = await DisasterReportModel.findById(id).select('reporter category');
      if (!report) throw new NotFoundError('Report not found', 'REPORT_NOT_FOUND');
      const reporter = await UserModel.findById(report.reporter)
        .select('displayName phone email language')
        .lean();
      if (!reporter) throw new NotFoundError('The reporter no longer exists', 'REPORTER_NOT_FOUND');

      await recordAudit({
        action: 'report.reveal_reporter',
        actor: { id: auth.userId, role: auth.role },
        target: { type: 'DisasterReport', id: report._id },
        summary: `Revealed reporter contact details. Reason: ${input.reason.slice(0, 250)}`,
        request: auditRequest(meta),
      });
      await notifyUser({
        user: report.reporter,
        type: 'system',
        title: 'Contact details accessed',
        body: 'An authorised official accessed your contact details in connection with your report.',
        related: { model: 'DisasterReport', id: report._id },
      });
      return {
        displayName: reporter.displayName,
        ...(reporter.phone ? { phone: reporter.phone } : {}),
        ...(reporter.email ? { email: reporter.email } : {}),
        language: reporter.language,
      };
    },
  };
}

export type GovReportsService = ReturnType<typeof createGovReportsService>;
