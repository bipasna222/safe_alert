import { trusted, type QueryFilter, type Types } from 'mongoose';
import type { z } from 'zod';
import type { AppContext } from '../../context.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { ConflictError, NotFoundError, ValidationError } from '../../errors/AppError.js';
import { paginate } from '../../utils/pagination.js';
import { auditRequest, recordAudit } from '../audit/audit.service.js';
import {
  NotificationModel,
  type INotification,
  type NotificationType,
} from '../notifications/notification.model.js';
import { UserLocationModel } from '../users/userLocation.model.js';
import { UserModel } from '../users/user.model.js';
import { AffectedAreaModel, type AffectedAreaDocument } from '../zones/affectedArea.model.js';
import { toAlert, type AlertContext, type AlertDto } from './alerts.dto.js';
import {
  AlertModel,
  type AlertDocument,
  type AlertLevel,
  type IAlert,
  type LocalizedText,
} from './alert.model.js';
import type {
  cancelAlertBodySchema,
  issueAlertBodySchema,
  listAlertsQuerySchema,
  updateAlertBodySchema,
} from './alerts.validation.js';

type Meta = { ip?: string; userAgent?: string; requestId?: string };
type AudienceKind = 'inside_zone' | 'outside_zone';
interface Recipient {
  id: Types.ObjectId;
  language: 'ne' | 'en';
  audience: AudienceKind;
}

/**
 * A device's last reported position counts as "inside the zone" for this long (SRS decision D3,
 * option B: over-warning someone who just left is cheaper than missing someone still there).
 */
export const FRESH_LOCATION_MINUTES = 60;
const BATCH = 1000;
const CANCELLATION_VISIBLE_HOURS = 24;

const NOTIFICATION_TYPE: Record<AlertLevel, NotificationType> = {
  critical: 'alert_critical',
  advisory: 'alert_advisory',
  info: 'alert_info',
};
const pick = (text: LocalizedText, language: 'ne' | 'en') =>
  language === 'ne' && text.ne ? text.ne : text.en;
const chunk = <T>(items: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, i * size + size),
  );

/**
 * Emergency alerts (SRS §7).
 *
 * Targeting rules:
 *  - an alert can only target an APPROVED, currently valid hazard zone (nothing else exists to
 *    point at — no coordinates, no radius);
 *  - INSIDE the polygon (fresh position, citizens only) → `inside_zone` audience; for a critical
 *    alert that is the ONLY audience that receives critical priority;
 *  - everyone else who is informed (home district listed by the official) → `outside_zone`,
 *    ordinary priority.
 *
 * Delivery today is an in-app notification per recipient. FCM push is not built yet, so nothing
 * here claims a phone made a sound.
 */
export function createAlertsService(ctx: AppContext) {
  const actor = (auth: AuthContext) => ({ id: auth.userId, role: auth.role });

  // -- audience -------------------------------------------------------------------------------

  async function citizensIn(ids: Types.ObjectId[]) {
    const found: { _id: Types.ObjectId; language: 'ne' | 'en' }[] = [];
    for (const part of chunk(ids, 5000)) {
      found.push(
        ...(await UserModel.find({ _id: trusted({ $in: part }), role: 'citizen', status: 'active' })
          .select('language')
          .lean()),
      );
    }
    return found;
  }

  /** Citizens whose fresh position lies inside the zone polygon. */
  async function insideRecipients(zone: AffectedAreaDocument): Promise<Recipient[]> {
    const since = new Date(ctx.now().getTime() - FRESH_LOCATION_MINUTES * 60_000);
    const positions = await UserLocationModel.find({
      location: trusted({ $geoWithin: { $geometry: zone.toObject().geometry } }),
      capturedAt: trusted({ $gte: since }),
    })
      .select('user')
      .lean();
    const citizens = await citizensIn(positions.map((p) => p.user));
    return citizens.map((c) => ({
      id: c._id,
      language: c.language,
      audience: 'inside_zone' as const,
    }));
  }

  async function outsideRecipients(
    districts: string[],
    exclude: Set<string>,
  ): Promise<Recipient[]> {
    if (districts.length === 0) return [];
    const people = await UserModel.find({
      role: 'citizen',
      status: 'active',
      'homeArea.districtCode': trusted({ $in: districts }),
    })
      .select('language')
      .lean();
    return people
      .filter((p) => !exclude.has(String(p._id)))
      .map((p) => ({ id: p._id, language: p.language, audience: 'outside_zone' as const }));
  }

  async function chainIds(root: AlertDocument): Promise<Types.ObjectId[]> {
    const rest = await AlertModel.find({ relatedAlert: root._id }).select('_id').lean();
    return [root._id, ...rest.map((a) => a._id)];
  }

  /** Everyone already told about this alert chain (so updates and the all-clear reach them). */
  async function priorRecipients(root: AlertDocument): Promise<Recipient[]> {
    const rows = await NotificationModel.find({
      'related.model': 'Alert',
      'related.id': trusted({ $in: await chainIds(root) }),
    })
      .select('user audience')
      .lean();
    const byUser = new Map<string, AudienceKind>();
    for (const row of rows) {
      if (row.audience === 'inside_zone' || !byUser.has(String(row.user)))
        byUser.set(
          String(row.user),
          row.audience === 'inside_zone' ? 'inside_zone' : 'outside_zone',
        );
    }
    const citizens = await citizensIn(
      [...byUser.keys()].map((id) => id as unknown as Types.ObjectId),
    );
    return citizens.map((c) => ({
      id: c._id,
      language: c.language,
      audience: byUser.get(String(c._id)) ?? 'outside_zone',
    }));
  }

  const dedupe = (recipients: Recipient[]): Recipient[] => {
    const merged = new Map<string, Recipient>();
    for (const r of recipients) {
      const existing = merged.get(String(r.id));
      if (!existing || (r.audience === 'inside_zone' && existing.audience !== 'inside_zone'))
        merged.set(String(r.id), r);
    }
    return [...merged.values()];
  };

  async function fanOut(
    alert: AlertDocument,
    recipients: Recipient[],
    type: NotificationType,
  ): Promise<void> {
    for (const part of chunk(recipients, BATCH)) {
      const docs: Partial<INotification>[] = part.map((r) => ({
        user: r.id,
        type,
        channel: 'in_app',
        // Critical priority exists ONLY for people inside the polygon (the model enforces it too).
        priority:
          r.audience === 'inside_zone'
            ? alert.level === 'critical'
              ? 'critical'
              : alert.level === 'advisory'
                ? 'high'
                : 'normal'
            : 'normal',
        audience: r.audience,
        title: pick(alert.title, r.language).slice(0, 120),
        body: pick(alert.body, r.language).slice(0, 500),
        related: { model: 'Alert', id: alert._id },
        dedupeKey: `alert:${String(alert._id)}:${String(r.id)}`,
        status: 'delivered',
        deliveredAt: ctx.now(),
        expiresAt:
          alert.expiresAt > ctx.now()
            ? new Date(alert.expiresAt.getTime() + 7 * 24 * 3600_000)
            : new Date(ctx.now().getTime() + 7 * 24 * 3600_000),
      }));
      try {
        await NotificationModel.insertMany(docs, { ordered: false });
      } catch (error) {
        // A retried fan-out hits the unique dedupeKey: those users were already notified.
        if (
          (error as { code?: number }).code !== 11000 &&
          !(error as { writeErrors?: unknown[] }).writeErrors
        )
          throw error;
      }
    }
  }

  const counts = (recipients: Recipient[]) => ({
    inside: recipients.filter((r) => r.audience === 'inside_zone').length,
    outside: recipients.filter((r) => r.audience === 'outside_zone').length,
  });

  // -- helpers --------------------------------------------------------------------------------

  async function alertContext(
    alerts: (IAlert & { _id: Types.ObjectId })[],
    withUpdateCounts: boolean,
  ): Promise<AlertContext> {
    const zoneIds = [...new Set(alerts.map((a) => String(a.zone)))];
    const roots = [...new Set(alerts.map((a) => String(a.relatedAlert ?? a._id)))];
    const personIds = [
      ...new Set(
        alerts.flatMap((a) => [
          String(a.issuedBy),
          ...(a.cancellation ? [String(a.cancellation.by)] : []),
        ]),
      ),
    ];
    const [zones, rootRows, people, updateCounts] = await Promise.all([
      AffectedAreaModel.find({ _id: trusted({ $in: zoneIds }) })
        .select('title hazardType severity')
        .lean(),
      AlertModel.find({ _id: trusted({ $in: roots }) })
        .select('status')
        .lean(),
      UserModel.find({ _id: trusted({ $in: personIds }) })
        .select('displayName')
        .lean(),
      withUpdateCounts
        ? AlertModel.aggregate<{ _id: Types.ObjectId; n: number }>([
            { $match: { relatedAlert: { $in: alerts.map((a) => a._id) }, kind: 'update' } },
            { $group: { _id: '$relatedAlert', n: { $sum: 1 } } },
          ])
        : Promise.resolve([]),
    ]);
    return {
      zones: new Map(
        zones.map((z) => [
          String(z._id),
          { title: z.title, hazardType: z.hazardType, severity: z.severity },
        ]),
      ),
      people: new Map(people.map((p) => [String(p._id), p.displayName])),
      rootStatus: new Map(rootRows.map((r) => [String(r._id), r.status])),
      now: ctx.now(),
      ...(withUpdateCounts
        ? { updates: new Map(updateCounts.map((u) => [String(u._id), u.n])) }
        : {}),
    };
  }

  async function loadRoot(id: string): Promise<AlertDocument> {
    const alert = await AlertModel.findOne({ _id: id, kind: 'alert' });
    if (!alert) throw new NotFoundError('Alert not found', 'ALERT_NOT_FOUND');
    return alert;
  }
  function assertActive(root: AlertDocument): void {
    if (root.status === 'cancelled')
      throw new ConflictError('This alert has been cancelled', 'ALERT_CANCELLED');
    if (root.expiresAt <= ctx.now())
      throw new ConflictError('This alert has expired', 'ALERT_EXPIRED');
  }
  function assertConfirmed(level: AlertLevel, confirm: boolean | undefined): void {
    if (level === 'critical' && confirm !== true) {
      throw new ValidationError('A critical alert needs explicit confirmation', [
        {
          location: 'body',
          path: 'confirm',
          message: 'set confirm: true to send a critical alert',
          code: 'CONFIRMATION_REQUIRED',
        },
      ]);
    }
  }
  const audit = (
    auth: AuthContext,
    action: string,
    alert: AlertDocument,
    summary: string,
    meta: Meta,
  ) =>
    recordAudit({
      action,
      actor: actor(auth),
      target: { type: 'Alert', id: alert._id },
      summary,
      request: auditRequest(meta),
    });

  async function detail(root: AlertDocument): Promise<AlertDto> {
    const history = await AlertModel.find({ relatedAlert: root._id })
      .sort({ issuedAt: 1, _id: 1 })
      .lean();
    const all = [root.toObject(), ...history];
    const context = await alertContext(all, false);
    const ids = all.map((a) => a._id);
    const stats = await NotificationModel.aggregate<{
      _id: AudienceKind;
      total: number;
      read: number;
    }>([
      { $match: { 'related.model': 'Alert', 'related.id': { $in: ids } } },
      {
        $group: {
          _id: { user: '$user', audience: '$audience' },
          read: { $max: { $cond: [{ $ifNull: ['$readAt', false] }, 1, 0] } },
        },
      },
      { $group: { _id: '$_id.audience', total: { $sum: 1 }, read: { $sum: '$read' } } },
    ]);
    const get = (a: AudienceKind) => stats.find((s) => s._id === a);
    return {
      ...toAlert(root.toObject(), context),
      delivery: {
        recipients: (get('inside_zone')?.total ?? 0) + (get('outside_zone')?.total ?? 0),
        inside: get('inside_zone')?.total ?? 0,
        outside: get('outside_zone')?.total ?? 0,
        read: (get('inside_zone')?.read ?? 0) + (get('outside_zone')?.read ?? 0),
        channel: 'in_app',
        push: 'not_implemented',
      },
      history: history.map((h) => toAlert(h, context)),
    };
  }

  // -- use-cases ------------------------------------------------------------------------------

  return {
    async list(query: z.output<typeof listAlertsQuerySchema>) {
      const filter: QueryFilter<IAlert> = { kind: 'alert' };
      const now = ctx.now();
      if (query.status === 'cancelled') filter.status = 'cancelled';
      if (query.status === 'active')
        Object.assign(filter, { status: 'issued', expiresAt: trusted({ $gt: now }) });
      if (query.status === 'expired')
        Object.assign(filter, { status: 'issued', expiresAt: trusted({ $lte: now }) });
      if (query.level) filter.level = query.level;
      if (query.zoneId) filter.zone = query.zoneId;
      const page = await paginate(AlertModel, filter, query);
      const context = await alertContext(page.items, true);
      return {
        items: page.items.map((a) => toAlert(a, context)),
        meta: page.meta,
      };
    },

    async get(id: string) {
      return detail(await loadRoot(id));
    },

    async issue(auth: AuthContext, input: z.output<typeof issueAlertBodySchema>, meta: Meta) {
      assertConfirmed(input.level, input.confirm);
      const zone = await AffectedAreaModel.findById(input.zoneId);
      if (!zone) throw new NotFoundError('Zone not found', 'ZONE_NOT_FOUND');
      const now = ctx.now();
      if (zone.status !== 'approved') {
        throw new ConflictError(
          'Alerts can only target an APPROVED hazard zone',
          'ZONE_NOT_APPROVED',
          { status: zone.status },
        );
      }
      if (!zone.validFrom || !zone.validUntil || zone.validFrom > now || zone.validUntil <= now) {
        throw new ConflictError('This zone is not currently valid', 'ZONE_NOT_ACTIVE');
      }
      const expiresAt = input.expiresAt ?? zone.validUntil;
      if (expiresAt <= now || expiresAt > zone.validUntil) {
        throw new ValidationError(
          'expiresAt must be in the future and no later than the zone’s validity end',
          [
            {
              location: 'body',
              path: 'expiresAt',
              message: 'outside the zone validity window',
              code: 'custom',
            },
          ],
        );
      }
      // Guard against a double click / double submit sending the same alert twice.
      const duplicate = await AlertModel.exists({
        zone: zone._id,
        kind: 'alert',
        status: 'issued',
        'title.en': input.title.en,
        issuedBy: auth.userId,
        issuedAt: trusted({ $gt: new Date(now.getTime() - 60_000) }),
      });
      if (duplicate)
        throw new ConflictError('An identical alert was issued a moment ago', 'DUPLICATE_ALERT');

      const alert = await AlertModel.create({
        kind: 'alert',
        level: input.level,
        zone: zone._id,
        title: input.title,
        body: input.body,
        ...(input.instructions ? { instructions: input.instructions } : {}),
        informDistrictCodes: input.informDistrictCodes,
        issuedBy: auth.userId,
        issuedAt: now,
        expiresAt,
      });

      const inside = await insideRecipients(zone);
      const outside = await outsideRecipients(
        input.informDistrictCodes,
        new Set(inside.map((r) => String(r.id))),
      );
      const recipients = [...inside, ...outside];
      await fanOut(alert, recipients, NOTIFICATION_TYPE[input.level]);
      alert.audience = counts(recipients);
      await alert.save();

      await audit(
        auth,
        'alert.issue',
        alert,
        `Issued ${input.level} alert for zone "${zone.title}": ${alert.audience.inside} inside, ${alert.audience.outside} informed`,
        meta,
      );
      return detail(alert);
    },

    /** Immutable alerts: an update is a NEW linked record that reaches everyone already told, plus anyone newly inside. */
    async update(
      auth: AuthContext,
      id: string,
      input: z.output<typeof updateAlertBodySchema>,
      meta: Meta,
    ) {
      const root = await loadRoot(id);
      assertActive(root);
      const level = input.level ?? root.level;
      if (input.level || level === 'critical') assertConfirmed(level, input.confirm);
      const zone = await AffectedAreaModel.findById(root.zone);
      if (!zone || zone.status !== 'approved') {
        throw new ConflictError(
          'The zone behind this alert is no longer approved (lifted or superseded). Cancel this alert and issue a new one.',
          'ZONE_NOT_ACTIVE',
        );
      }
      const now = ctx.now();
      const update = await AlertModel.create({
        kind: 'update',
        level,
        zone: root.zone,
        title: input.title ?? root.title,
        body: input.body ?? root.body,
        ...((input.instructions ?? root.instructions)
          ? { instructions: input.instructions ?? root.instructions }
          : {}),
        informDistrictCodes: root.informDistrictCodes,
        issuedBy: auth.userId,
        issuedAt: now,
        expiresAt: root.expiresAt,
        relatedAlert: root._id,
      });
      const recipients = dedupe([
        ...(await insideRecipients(zone)),
        ...(await priorRecipients(root)),
      ]);
      await fanOut(update, recipients, NOTIFICATION_TYPE[level]);
      update.audience = counts(recipients);
      await update.save();
      await audit(
        auth,
        'alert.update',
        update,
        `Updated alert (${Object.keys(input)
          .filter((k) => k !== 'confirm')
          .join(', ')}); reached ${recipients.length}`,
        meta,
      );
      return detail(root);
    },

    /** All-clear or correction. The original becomes `cancelled`; everyone it reached is told. */
    async cancel(
      auth: AuthContext,
      id: string,
      input: z.output<typeof cancelAlertBodySchema>,
      meta: Meta,
    ) {
      const root = await loadRoot(id);
      assertActive(root);
      const now = ctx.now();
      const recipients = await priorRecipients(root);

      root.status = 'cancelled';
      root.cancellation = { type: input.type, reason: input.reason, by: auth.userId, at: now };
      await root.save();

      const defaults: Record<string, { title: LocalizedText; body: LocalizedText }> = {
        all_clear: {
          title: { en: `All clear: ${root.title.en}`.slice(0, 120) },
          body: { en: 'The danger has passed. Thank you for staying safe.' },
        },
        correction: {
          title: { en: `Correction: ${root.title.en}`.slice(0, 120) },
          body: { en: 'The earlier alert was withdrawn. You do not need to take any action.' },
        },
      };
      const fallback = defaults[input.type] as { title: LocalizedText; body: LocalizedText };
      const notice = await AlertModel.create({
        kind: 'cancellation',
        level: 'info',
        zone: root.zone,
        title: fallback.title,
        body: input.message ?? fallback.body,
        informDistrictCodes: root.informDistrictCodes,
        issuedBy: auth.userId,
        issuedAt: now,
        expiresAt: new Date(now.getTime() + CANCELLATION_VISIBLE_HOURS * 3600_000),
        relatedAlert: root._id,
        status: 'cancelled',
        cancellation: { type: input.type, reason: input.reason, by: auth.userId, at: now },
      });
      // Not marked critical: the all-clear is information, whoever receives it.
      await fanOut(
        notice,
        recipients.map((r) => ({ ...r, audience: 'outside_zone' as const })),
        'alert_all_clear',
      );
      notice.audience = counts(recipients);
      await notice.save();
      await audit(
        auth,
        'alert.cancel',
        root,
        `Cancelled alert (${input.type}): ${input.reason.slice(0, 200)}; told ${recipients.length}`,
        meta,
      );
      return detail(root);
    },
  };
}

export type AlertsService = ReturnType<typeof createAlertsService>;
