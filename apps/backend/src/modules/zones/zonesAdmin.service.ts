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
import { auditRequest, recordAudit } from '../audit/audit.service.js';
import { AlertModel } from '../alerts/alert.model.js';
import { DisasterReportModel } from '../reports/disasterReport.model.js';
import { UserModel } from '../users/user.model.js';
import {
  AffectedAreaModel,
  type AffectedAreaDocument,
  type IAffectedArea,
} from './affectedArea.model.js';
import { toZoneAdmin } from './zonesAdmin.dto.js';
import type {
  approveZoneBodySchema,
  createZoneBodySchema,
  liftZoneBodySchema,
  listZonesQuerySchema,
  returnZoneBodySchema,
  submitZoneBodySchema,
  updateZoneBodySchema,
} from './zonesAdmin.validation.js';

type Meta = { ip?: string; userAgent?: string; requestId?: string };
type ZoneRow = IAffectedArea & { _id: Types.ObjectId };

/**
 * Hazard-zone management for government staff.
 *
 * Lifecycle: draft → pending_approval → approved → lifted | superseded (| expired by date).
 * Separation of duties: the person who drafted (or submitted) a zone can NEVER approve it — checked
 * here for a clear 403 and again by the model as a last line of defence.
 * Amendment: an approved zone is never edited; `amend` clones it into a new draft version that
 * goes through the full cycle, and approving it supersedes the old version.
 */
export function createZonesAdminService(ctx: AppContext) {
  const actor = (auth: AuthContext) => ({ id: auth.userId, role: auth.role });
  const notFound = () => new NotFoundError('Zone not found', 'ZONE_NOT_FOUND');

  async function peopleFor(rows: ZoneRow[]) {
    const ids = [
      ...new Set(rows.flatMap((z) => [z.draftedBy, z.approvedBy].filter(Boolean).map(String))),
    ];
    const users = await UserModel.find({ _id: trusted({ $in: ids }) })
      .select('displayName role')
      .lean();
    return new Map(users.map((u) => [String(u._id), { name: u.displayName, role: u.role }]));
  }
  const dto = async (rows: ZoneRow[], geometry: boolean) => {
    const people = await peopleFor(rows);
    return rows.map((row) => toZoneAdmin(row, people, ctx.now(), { geometry }));
  };

  async function load(id: string): Promise<AffectedAreaDocument> {
    const zone = await AffectedAreaModel.findById(id);
    if (!zone) throw notFound();
    return zone;
  }
  /** Drafts may be edited, submitted or discarded by their drafter, or by a Government Admin. */
  function assertCanWorkOnDraft(auth: AuthContext, zone: AffectedAreaDocument): void {
    if (zone.status !== 'draft')
      throw new ConflictError(
        `Only a draft can be changed (this zone is ${zone.status})`,
        'ZONE_NOT_DRAFT',
      );
    if (String(zone.draftedBy) !== String(auth.userId) && auth.role !== 'government_admin') {
      throw new ForbiddenError(
        'Only the drafter or a Government Admin can change this draft',
        'NOT_DRAFTER',
      );
    }
  }
  async function assertEvidenceExists(ids: string[] | undefined): Promise<void> {
    if (!ids || ids.length === 0) return;
    const found = await DisasterReportModel.countDocuments({ _id: trusted({ $in: ids }) });
    if (found !== new Set(ids).size) {
      throw new ValidationError('Some evidence reports do not exist', [
        {
          location: 'body',
          path: 'evidenceReportIds',
          message: 'unknown report id',
          code: 'REPORT_NOT_FOUND',
        },
      ]);
    }
  }
  const audit = (
    auth: AuthContext,
    action: string,
    zone: AffectedAreaDocument,
    summary: string,
    meta: Meta,
  ) =>
    recordAudit({
      action,
      actor: actor(auth),
      target: { type: 'AffectedArea', id: zone._id },
      summary,
      request: auditRequest(meta),
    });

  return {
    async list(query: z.output<typeof listZonesQuerySchema>) {
      const filter: QueryFilter<IAffectedArea> = {};
      const now = ctx.now();
      if (query.status === 'active') {
        filter.status = 'approved';
        filter.validUntil = trusted({ $gt: now });
      } else if (query.status) {
        filter.status = query.status as IAffectedArea['status'];
      }
      if (query.hazardType) filter.hazardType = query.hazardType;
      if (query.severity) filter.severity = query.severity;
      const withGeometry = query.includeGeometry === 'true';
      const page = await paginate(
        AffectedAreaModel,
        filter,
        query,
        withGeometry ? {} : { select: { geometry: 0 } },
      );
      return { items: await dto(page.items, withGeometry), meta: page.meta };
    },

    async get(id: string) {
      const zone = await AffectedAreaModel.findById(id).lean();
      if (!zone) throw notFound();
      return (await dto([zone], true))[0];
    },

    async create(auth: AuthContext, input: z.output<typeof createZoneBodySchema>, meta: Meta) {
      await assertEvidenceExists(input.evidenceReportIds);
      const zone = await AffectedAreaModel.create({
        title: input.title,
        ...(input.description ? { description: input.description } : {}),
        hazardType: input.hazardType,
        severity: input.severity,
        geometry: input.geometry,
        draftedBy: auth.userId,
        ...(input.evidenceReportIds ? { evidenceReports: input.evidenceReportIds } : {}),
      });
      await audit(
        auth,
        'zone.create_draft',
        zone,
        `Drafted zone "${zone.title}" (${zone.areaKm2} km²)`,
        meta,
      );
      return (await dto([zone.toObject()], true))[0];
    },

    async update(
      auth: AuthContext,
      id: string,
      input: z.output<typeof updateZoneBodySchema>,
      meta: Meta,
    ) {
      const zone = await load(id);
      assertCanWorkOnDraft(auth, zone);
      await assertEvidenceExists(input.evidenceReportIds);
      if (input.title !== undefined) zone.title = input.title;
      if (input.description !== undefined) zone.description = input.description;
      if (input.hazardType !== undefined) zone.hazardType = input.hazardType;
      if (input.severity !== undefined) zone.severity = input.severity;
      if (input.geometry !== undefined) zone.geometry = input.geometry;
      if (input.evidenceReportIds !== undefined)
        zone.evidenceReports = input.evidenceReportIds as unknown as Types.ObjectId[];
      await zone.save();
      await audit(
        auth,
        'zone.update_draft',
        zone,
        `Edited draft "${zone.title}" (${Object.keys(input).join(', ')})`,
        meta,
      );
      return (await dto([zone.toObject()], true))[0];
    },

    async discard(auth: AuthContext, id: string, meta: Meta): Promise<void> {
      const zone = await load(id);
      assertCanWorkOnDraft(auth, zone);
      await AffectedAreaModel.deleteOne({ _id: zone._id, status: 'draft' });
      await audit(auth, 'zone.discard_draft', zone, `Discarded draft "${zone.title}"`, meta);
    },

    async submit(
      auth: AuthContext,
      id: string,
      input: z.output<typeof submitZoneBodySchema>,
      meta: Meta,
    ) {
      const zone = await load(id);
      assertCanWorkOnDraft(auth, zone);
      const from = input.validFrom ?? ctx.now();
      if (input.validUntil <= ctx.now() || input.validUntil <= from) {
        throw new ValidationError('validUntil must be in the future and after validFrom', [
          {
            location: 'body',
            path: 'validUntil',
            message: 'must be in the future and after validFrom',
            code: 'custom',
          },
        ]);
      }
      zone.status = 'pending_approval';
      zone.validFrom = from;
      zone.validUntil = input.validUntil;
      zone.returnComment = undefined;
      await zone.save();
      await audit(auth, 'zone.submit', zone, `Submitted "${zone.title}" for approval`, meta);
      return (await dto([zone.toObject()], true))[0];
    },

    async returnToDraft(
      auth: AuthContext,
      id: string,
      input: z.output<typeof returnZoneBodySchema>,
      meta: Meta,
    ) {
      const zone = await load(id);
      if (zone.status !== 'pending_approval')
        throw new ConflictError(
          'Only a zone awaiting approval can be returned',
          'ZONE_NOT_PENDING',
        );
      zone.status = 'draft';
      zone.returnComment = input.comment;
      await zone.save();
      await audit(
        auth,
        'zone.return',
        zone,
        `Returned "${zone.title}" to draft: ${input.comment.slice(0, 200)}`,
        meta,
      );
      return (await dto([zone.toObject()], true))[0];
    },

    async approve(
      auth: AuthContext,
      id: string,
      input: z.output<typeof approveZoneBodySchema>,
      meta: Meta,
    ) {
      const zone = await load(id);
      if (zone.status !== 'pending_approval')
        throw new ConflictError(
          'Only a zone awaiting approval can be approved',
          'ZONE_NOT_PENDING',
        );
      if (String(zone.draftedBy) === String(auth.userId)) {
        throw new ForbiddenError(
          'Separation of duties: you cannot approve a zone you drafted. Ask another Government Admin.',
          'SEPARATION_OF_DUTIES',
        );
      }
      // The database allows one approved version per lineage, so retire the old version first.
      const previous = zone.supersedes
        ? await AffectedAreaModel.findOne({ _id: zone.supersedes, status: 'approved' })
        : null;
      if (previous) {
        previous.status = 'superseded';
        await previous.save();
      }
      try {
        zone.status = 'approved';
        zone.approvedBy = auth.userId;
        zone.approvedAt = ctx.now();
        await zone.save();
      } catch (error) {
        if (previous)
          await AffectedAreaModel.updateOne(
            { _id: previous._id },
            { $set: { status: 'approved' } },
          );
        throw error;
      }
      await audit(
        auth,
        'zone.approve',
        zone,
        `Approved "${zone.title}" v${zone.version}${previous ? ` (superseding v${previous.version})` : ''}${input.note ? `: ${input.note}` : ''}`,
        meta,
      );
      return (await dto([zone.toObject()], true))[0];
    },

    /** Start a new version of an approved zone. The approved one stays live until the new one is approved. */
    async amend(auth: AuthContext, id: string, meta: Meta) {
      const source = await load(id);
      if (source.status !== 'approved')
        throw new ConflictError('Only an approved zone can be amended', 'ZONE_NOT_APPROVED');
      const open = await AffectedAreaModel.exists({
        lineage: source.lineage,
        status: trusted({ $in: ['draft', 'pending_approval'] }),
      });
      if (open)
        throw new ConflictError(
          'A newer version of this zone is already being prepared',
          'AMENDMENT_IN_PROGRESS',
        );
      const latest = await AffectedAreaModel.findOne({ lineage: source.lineage })
        .sort({ version: -1 })
        .select('version')
        .lean();
      const draft = await AffectedAreaModel.create({
        title: source.title,
        ...(source.description ? { description: source.description } : {}),
        hazardType: source.hazardType,
        severity: source.severity,
        geometry: source.geometry,
        draftedBy: auth.userId,
        lineage: source.lineage,
        version: (latest?.version ?? source.version) + 1,
        supersedes: source._id,
        evidenceReports: source.evidenceReports,
      });
      await audit(auth, 'zone.amend', draft, `Started v${draft.version} of "${draft.title}"`, meta);
      return (await dto([draft.toObject()], true))[0];
    },

    async lift(
      auth: AuthContext,
      id: string,
      input: z.output<typeof liftZoneBodySchema>,
      meta: Meta,
    ) {
      const zone = await load(id);
      if (zone.status !== 'approved')
        throw new ConflictError('Only an approved zone can be lifted', 'ZONE_NOT_APPROVED');
      const activeAlerts = await AlertModel.countDocuments({
        zone: zone._id,
        kind: 'alert',
        status: 'issued',
        expiresAt: trusted({ $gt: ctx.now() }),
      });
      if (activeAlerts > 0) {
        throw new ConflictError(
          'Cancel the active alerts for this zone first (send an all-clear), then lift it',
          'ZONE_HAS_ACTIVE_ALERTS',
          { activeAlerts },
        );
      }
      zone.status = 'lifted';
      zone.liftedBy = auth.userId;
      zone.liftedAt = ctx.now();
      zone.liftReason = input.reason;
      await zone.save();
      await audit(
        auth,
        'zone.lift',
        zone,
        `Lifted "${zone.title}": ${input.reason.slice(0, 200)}`,
        meta,
      );
      return (await dto([zone.toObject()], true))[0];
    },
  };
}

export type ZonesAdminService = ReturnType<typeof createZonesAdminService>;
