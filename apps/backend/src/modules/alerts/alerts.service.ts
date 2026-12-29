import { Types, trusted, type QueryFilter } from 'mongoose';
import type { z } from 'zod';
import type { AppContext } from '../../context.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { ConflictError, NotFoundError, ValidationError } from '../../errors/AppError.js';
import { densifyForQuery } from '../../utils/geo.js';
import { paginate } from '../../utils/pagination.js';
import { auditRequest, recordAudit } from '../audit/audit.service.js';
import { DeviceTokenModel } from '../notifications/deviceToken.model.js';
import {
  NotificationModel,
  type INotification,
  type NotificationType,
} from '../notifications/notification.model.js';
import { emptyPushStats, pushStatsForRecords, sumPushStats } from '../push/push.stats.js';
import { rooms, type AlertChangedEvent } from '../realtime/realtime.hub.js';
import { UserLocationModel } from '../users/userLocation.model.js';
import { UserModel } from '../users/user.model.js';
import { AffectedAreaModel, type IAffectedArea } from '../zones/affectedArea.model.js';
import {
  toAlert,
  toPublicAlert,
  type AlertContext,
  type AlertDto,
  type PublicAlertDto,
} from './alerts.dto.js';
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
type Language = 'ne' | 'en';
interface Recipient {
  id: Types.ObjectId;
  language: Language;
  audience: AudienceKind;
}
type AlertLean = IAlert & { _id: Types.ObjectId };

/**
 * A device's last reported position counts as "inside the zone" for this long (SRS decision D3,
 * option B: over-warning someone who just left is cheaper than missing someone still there).
 */
export const FRESH_LOCATION_MINUTES = 60;
const BATCH = 1000;
const CANCELLATION_VISIBLE_HOURS = 24;
/** A fan-out still `pending` this long after issue is assumed to have died and is re-run. */
export const FANOUT_RETRY_AFTER_MS = 60_000;
const FANOUT_MAX_ATTEMPTS = 5;
/** Inbox entries outlive their alert by this long, then MongoDB's TTL index removes them. */
const INBOX_RETENTION_MS = 7 * 24 * 3600_000;

const NOTIFICATION_TYPE: Record<AlertLevel, NotificationType> = {
  critical: 'alert_critical',
  advisory: 'alert_advisory',
  info: 'alert_info',
};
const pick = (text: LocalizedText, language: Language) =>
  language === 'ne' && text.ne ? text.ne : text.en;
const chunk = <T>(items: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, i * size + size),
  );
const isDuplicateKey = (error: unknown) => (error as { code?: number }).code === 11000;
const ignoreDuplicates = (error: unknown) => {
  // A retried fan-out hits the unique dedupeKey: those people/devices were already done.
  if (!isDuplicateKey(error) && !(error as { writeErrors?: unknown[] }).writeErrors) throw error;
};

/**
 * Wording for people who are NOT inside the zone (informational category): it names the
 * affected region, states who the alert is for, and neither alarms nor falsely reassures —
 * someone informed through their home district may in fact be there, so it never says
 * "you are safe".
 */
const INFORMATIONAL: Record<
  Language,
  { title: (r: string) => string; body: (h: string, r: string) => string }
> = {
  en: {
    title: (region) => `Information: ${region}`,
    body: (headline, region) =>
      `${headline}. This alert is for people in ${region}. If you are there, open SafeAlert for safety instructions.`,
  },
  ne: {
    title: (region) => `जानकारी: ${region}`,
    body: (headline, region) =>
      `${headline}। यो सूचना ${region} मा रहेका मानिसहरूका लागि हो। तपाईं त्यहाँ हुनुहुन्छ भने सुरक्षा निर्देशनका लागि SafeAlert खोल्नुहोस्।`,
  },
};
const UPDATE_PREFIX: Record<Language, string> = { en: 'Update: ', ne: 'अपडेट: ' };

/**
 * Emergency alerts (SRS §7).
 *
 * Targeting rules:
 *  - an alert can only target an APPROVED, currently valid hazard zone (nothing else exists to
 *    point at — no coordinates, no radius);
 *  - INSIDE the polygon (fresh position, citizens only) → `inside_zone` audience; for a critical
 *    alert that is the ONLY audience that receives critical priority;
 *  - everyone else who is informed (home district listed by the official) → `outside_zone`,
 *    ordinary priority and informational wording.
 *
 * Delivery: one in-app inbox entry per person (the source of truth, always created), plus one
 * queued push per registered device when push is enabled. The push dispatcher sends them;
 * Socket.IO tells connected dashboards and apps that something changed.
 */
export function createAlertsService(ctx: AppContext) {
  const actor = (auth: AuthContext) => ({ id: auth.userId, role: auth.role });

  // -- audience -------------------------------------------------------------------------------

  async function citizensIn(ids: Types.ObjectId[]) {
    const found: { _id: Types.ObjectId; language: Language }[] = [];
    for (const part of chunk(ids, 5000)) {
      found.push(
        ...(await UserModel.find({ _id: trusted({ $in: part }), role: 'citizen', status: 'active' })
          .select('language')
          .lean()),
      );
    }
    return found;
  }

  /**
   * Citizens whose fresh position lies inside the zone polygon (MongoDB 2dsphere `$geoWithin`).
   * Boundary rule: a position exactly on the edge counts as inside (an edge shared by two zones
   * belongs to both). The query polygon is densified so that it matches the polygon as drawn
   * (see densifyForQuery: otherwise long edges are bent by up to hundreds of metres).
   */
  async function insideRecipients(geometry: IAffectedArea['geometry']): Promise<Recipient[]> {
    const since = new Date(ctx.now().getTime() - FRESH_LOCATION_MINUTES * 60_000);
    const positions = await UserLocationModel.find({
      location: trusted({ $geoWithin: { $geometry: densifyForQuery(geometry) } }),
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

  async function chainIds(rootId: Types.ObjectId): Promise<Types.ObjectId[]> {
    const rest = await AlertModel.find({ relatedAlert: rootId }).select('_id').lean();
    return [rootId, ...rest.map((a) => a._id)];
  }

  /** Everyone already told about this alert chain (so updates and the all-clear reach them). */
  async function priorRecipients(rootId: Types.ObjectId): Promise<Recipient[]> {
    const rows = await NotificationModel.find({
      channel: 'in_app',
      'related.model': 'Alert',
      'related.id': trusted({ $in: await chainIds(rootId) }),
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
    const citizens = await citizensIn([...byUser.keys()].map((id) => new Types.ObjectId(id)));
    return citizens.map((c) => ({
      id: c._id,
      language: c.language,
      audience: byUser.get(String(c._id)) ?? 'outside_zone',
    }));
  }

  /** One entry per person; being inside wins over being informed. */
  const dedupe = (recipients: Recipient[]): Recipient[] => {
    const merged = new Map<string, Recipient>();
    for (const r of recipients) {
      const existing = merged.get(String(r.id));
      if (!existing || (r.audience === 'inside_zone' && existing.audience !== 'inside_zone'))
        merged.set(String(r.id), r);
    }
    return [...merged.values()];
  };

  async function recipientsFor(record: AlertDocument): Promise<Recipient[]> {
    if (record.kind === 'cancellation')
      return priorRecipients(record.relatedAlert as Types.ObjectId);
    const zone = await AffectedAreaModel.findById(record.zone).select('geometry').lean();
    // The geometry is immutable once approved, so a retried fan-out targets the same polygon.
    const inside = zone ? await insideRecipients(zone.geometry) : [];
    if (record.kind === 'update') {
      return dedupe([...inside, ...(await priorRecipients(record.relatedAlert as Types.ObjectId))]);
    }
    const outside = await outsideRecipients(
      record.informDistrictCodes,
      new Set(inside.map((r) => String(r.id))),
    );
    return [...inside, ...outside];
  }

  // -- message text ---------------------------------------------------------------------------

  async function regionOf(record: AlertDocument): Promise<LocalizedText> {
    if (record.areaName) return record.areaName;
    const zone = await AffectedAreaModel.findById(record.zone).select('title').lean();
    return { en: zone?.title ?? 'the affected area' };
  }

  function textFor(record: AlertDocument, region: LocalizedText, r: Recipient) {
    const headline = pick(record.title, r.language);
    if (record.kind === 'cancellation') {
      return { title: headline, body: pick(record.body, r.language) };
    }
    const prefix = record.kind === 'update' ? UPDATE_PREFIX[r.language] : '';
    if (r.audience === 'inside_zone') {
      return { title: `${prefix}${headline}`, body: pick(record.body, r.language) };
    }
    const place = pick(region, r.language);
    return {
      title: INFORMATIONAL[r.language].title(place),
      body: `${prefix}${INFORMATIONAL[r.language].body(headline.replace(/[.।]\s*$/, ''), place)}`,
    };
  }

  function priorityFor(record: AlertDocument, audience: AudienceKind): INotification['priority'] {
    // Critical priority exists ONLY for people inside the polygon (the model enforces it too).
    if (record.kind === 'cancellation' || audience !== 'inside_zone') return 'normal';
    return record.level === 'critical'
      ? 'critical'
      : record.level === 'advisory'
        ? 'high'
        : 'normal';
  }

  // -- delivery -------------------------------------------------------------------------------

  async function fanOut(record: AlertDocument, recipients: Recipient[]): Promise<void> {
    const type: NotificationType =
      record.kind === 'cancellation' ? 'alert_all_clear' : NOTIFICATION_TYPE[record.level];
    const region = await regionOf(record);
    const now = ctx.now();
    const expiresAt = new Date(
      Math.max(record.expiresAt.getTime(), now.getTime()) + INBOX_RETENTION_MS,
    );
    const related = { model: 'Alert' as const, id: record._id };

    for (const part of chunk(recipients, BATCH)) {
      const content = new Map(
        part.map((r) => {
          const text = textFor(record, region, r);
          return [
            String(r.id),
            {
              title: text.title.slice(0, 120),
              body: text.body.slice(0, 500),
              priority: priorityFor(record, r.audience),
              audience: r.audience,
            },
          ];
        }),
      );
      const inboxKey = (userId: string) => `alert:${String(record._id)}:${userId}`;
      const inbox: Partial<INotification>[] = part.map((r) => ({
        user: r.id,
        type,
        channel: 'in_app',
        ...content.get(String(r.id))!,
        related,
        dedupeKey: inboxKey(String(r.id)),
        status: 'delivered',
        deliveredAt: now,
        expiresAt,
      }));
      await NotificationModel.insertMany(inbox, { ordered: false }).catch(ignoreDuplicates);

      if (!ctx.push.enabled) continue;
      const userIds = part.map((r) => r.id);
      const [entries, devices] = await Promise.all([
        NotificationModel.find({
          dedupeKey: trusted({ $in: part.map((r) => inboxKey(String(r.id))) }),
        })
          .select('_id user')
          .lean(),
        DeviceTokenModel.find({ user: trusted({ $in: userIds }), isActive: true })
          .select('_id user')
          .lean(),
      ]);
      const entryByUser = new Map(entries.map((e) => [String(e.user), e._id]));
      const pushes: Partial<INotification>[] = devices.map((device) => {
        const c = content.get(String(device.user))!;
        const entry = entryByUser.get(String(device.user));
        return {
          user: device.user,
          device: device._id,
          type,
          channel: 'push',
          ...c,
          related,
          ...(entry ? { inboxEntry: entry } : {}),
          // One push per device per alert record: a retried fan-out cannot send it twice.
          dedupeKey: `push:${String(record._id)}:${String(device._id)}`,
          status: 'queued',
          nextAttemptAt: now,
          expiresAt,
        };
      });
      if (pushes.length > 0)
        await NotificationModel.insertMany(pushes, { ordered: false }).catch(ignoreDuplicates);
    }
  }

  const counts = (recipients: Recipient[]) => ({
    inside: recipients.filter((r) => r.audience === 'inside_zone').length,
    outside: recipients.filter((r) => r.audience === 'outside_zone').length,
  });

  /**
   * Works out the audience and queues every notification. Never throws: a failure leaves the
   * record `pending` and the sweeper retries it, so issuing the alert itself is not lost.
   */
  async function runFanout(record: AlertDocument): Promise<void> {
    record.fanout.attempts += 1;
    try {
      const recipients = await recipientsFor(record);
      await fanOut(record, recipients);
      record.audience = counts(recipients);
      record.fanout.status = 'done';
      record.fanout.completedAt = ctx.now();
      record.fanout.lastError = undefined;
    } catch (error) {
      record.fanout.lastError = (error instanceof Error ? error.message : String(error)).slice(
        0,
        300,
      );
      ctx.logger.error(
        { err: error, alertId: String(record._id) },
        'alert fan-out failed; will retry',
      );
    }
    await record.save();
    if (record.fanout.status === 'done') ctx.push.kick();
  }

  function publish(record: AlertLean, root: AlertLean, kind?: AlertChangedEvent['kind']): void {
    const status: AlertChangedEvent['status'] =
      root.status === 'cancelled'
        ? 'cancelled'
        : root.expiresAt <= ctx.now()
          ? 'expired'
          : 'active';
    const event: AlertChangedEvent = {
      alertId: String(root._id),
      recordId: String(record._id),
      kind: kind ?? record.kind,
      level: record.level,
      status,
      zoneId: String(root.zone),
      expiresAt: root.expiresAt.toISOString(),
    };
    ctx.realtime.emit('government', rooms.gov, 'alert:changed', event);
    // Alerts are public information; apps decide locally whether the zone concerns them.
    ctx.realtime.emit('citizen', rooms.citizens, 'alert:changed', event);
  }

  /** Stops pushes for this chain that have not gone out yet (the dispatcher re-checks too). */
  async function dropQueuedPushes(recordIds: Types.ObjectId[], reason: string): Promise<void> {
    await NotificationModel.updateMany(
      {
        channel: 'push',
        status: 'queued',
        'related.model': 'Alert',
        'related.id': trusted({ $in: recordIds }),
      },
      { $set: { status: 'dropped', lastError: reason } },
    );
  }

  // -- helpers --------------------------------------------------------------------------------

  async function alertContext(
    alerts: AlertLean[],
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

  /** Delivery figures for officials: people reached in-app, and push outcomes. Counts only. */
  async function deliveryFor(all: AlertLean[]): Promise<NonNullable<AlertDto['delivery']>> {
    const ids = all.map((a) => a._id);
    const [people, pushPerRecord, reach] = await Promise.all([
      NotificationModel.aggregate<{ _id: AudienceKind; total: number; read: number }>([
        { $match: { channel: 'in_app', 'related.model': 'Alert', 'related.id': { $in: ids } } },
        {
          $group: {
            _id: { user: '$user', audience: '$audience' },
            read: { $max: { $cond: [{ $ifNull: ['$readAt', false] }, 1, 0] } },
          },
        },
        { $group: { _id: '$_id.audience', total: { $sum: 1 }, read: { $sum: '$read' } } },
      ]),
      pushStatsForRecords(ids),
      // What the devices that were addressed said they can do (honest coverage, §7.9).
      NotificationModel.aggregate<{
        devices: number;
        denied: number;
        critical: number;
        users: number;
      }>([
        { $match: { channel: 'push', 'related.model': 'Alert', 'related.id': all[0]!._id } },
        { $lookup: { from: 'devicetokens', localField: 'device', foreignField: '_id', as: 'd' } },
        { $unwind: '$d' },
        {
          $group: {
            _id: null,
            devices: { $sum: 1 },
            users: { $addToSet: '$user' },
            denied: {
              $sum: { $cond: [{ $eq: ['$d.permissions.notifications', 'denied'] }, 1, 0] },
            },
            critical: {
              $sum: { $cond: [{ $eq: ['$d.permissions.criticalAlerts', 'granted'] }, 1, 0] },
            },
          },
        },
        { $project: { devices: 1, denied: 1, critical: 1, users: { $size: '$users' } } },
      ]),
    ]);
    const get = (a: AudienceKind) => people.find((s) => s._id === a);
    const original = all[0]!;
    const originalRecipients = original.audience.inside + original.audience.outside;
    const r = reach[0];
    return {
      recipients: (get('inside_zone')?.total ?? 0) + (get('outside_zone')?.total ?? 0),
      inside: get('inside_zone')?.total ?? 0,
      outside: get('outside_zone')?.total ?? 0,
      read: (get('inside_zone')?.read ?? 0) + (get('outside_zone')?.read ?? 0),
      channels: ctx.push.enabled ? ['in_app', 'push'] : ['in_app'],
      fanout: original.fanout?.status ?? 'done',
      push: {
        enabled: ctx.push.enabled,
        ...sumPushStats(ids.map((id) => pushPerRecord.get(String(id)) ?? emptyPushStats())),
        reach: {
          devices: r?.devices ?? 0,
          withoutDevice: Math.max(0, originalRecipients - (r?.users ?? 0)),
          notificationsDenied: r?.denied ?? 0,
          criticalAlertsGranted: r?.critical ?? 0,
        },
      },
    };
  }

  async function detail(root: AlertDocument): Promise<AlertDto> {
    const history = await AlertModel.find({ relatedAlert: root._id })
      .sort({ issuedAt: 1, _id: 1 })
      .lean();
    const all = [root.toObject(), ...history];
    const context = await alertContext(all, false);
    return {
      ...toAlert(root.toObject(), context),
      delivery: await deliveryFor(all),
      history: history.map((h) => toAlert(h, context)),
    };
  }

  /** Root + its records, shaped for the public (no officials' names, reasons or counts). */
  async function publicView(roots: AlertLean[]): Promise<PublicAlertDto[]> {
    if (roots.length === 0) return [];
    const [records, zones] = await Promise.all([
      AlertModel.find({ relatedAlert: trusted({ $in: roots.map((r) => r._id) }) })
        .sort({ issuedAt: 1, _id: 1 })
        .lean(),
      AffectedAreaModel.find({ _id: trusted({ $in: roots.map((r) => r.zone) }) })
        .select('title hazardType severity')
        .lean(),
    ]);
    const now = ctx.now();
    return roots.map((root) =>
      toPublicAlert(
        root,
        records.filter((r) => String(r.relatedAlert) === String(root._id)),
        zones.find((z) => String(z._id) === String(root.zone)),
        now,
      ),
    );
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

    async issue(
      auth: AuthContext,
      input: z.output<typeof issueAlertBodySchema>,
      meta: Meta,
      idempotencyKey?: string,
    ): Promise<{ alert: AlertDto; replayed: boolean }> {
      // A network retry of the same submission returns the alert already issued.
      if (idempotencyKey) {
        const existing = await AlertModel.findOne({ issuedBy: auth.userId, idempotencyKey });
        if (existing) return { alert: await detail(existing), replayed: true };
      }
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

      let alert: AlertDocument;
      try {
        alert = await AlertModel.create({
          kind: 'alert',
          level: input.level,
          zone: zone._id,
          title: input.title,
          body: input.body,
          ...(input.instructions ? { instructions: input.instructions } : {}),
          ...(input.areaName ? { areaName: input.areaName } : {}),
          informDistrictCodes: input.informDistrictCodes,
          issuedBy: auth.userId,
          issuedAt: now,
          expiresAt,
          ...(idempotencyKey ? { idempotencyKey } : {}),
        });
      } catch (error) {
        // Two identical retries raced: the other one won; return its alert.
        if (isDuplicateKey(error) && idempotencyKey) {
          const existing = await AlertModel.findOne({ issuedBy: auth.userId, idempotencyKey });
          if (existing) return { alert: await detail(existing), replayed: true };
        }
        throw error;
      }

      await runFanout(alert);
      await audit(
        auth,
        'alert.issue',
        alert,
        `Issued ${input.level} alert for zone "${zone.title}": ${alert.audience.inside} inside, ${alert.audience.outside} informed${alert.fanout.status === 'pending' ? ' (delivery pending retry)' : ''}`,
        meta,
      );
      publish(alert.toObject(), alert.toObject());
      return { alert: await detail(alert), replayed: false };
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
        ...(root.areaName ? { areaName: root.areaName } : {}),
        informDistrictCodes: root.informDistrictCodes,
        issuedBy: auth.userId,
        issuedAt: now,
        expiresAt: root.expiresAt,
        relatedAlert: root._id,
      });
      // Older pushes still waiting would arrive after this one and replace it on the device.
      await dropQueuedPushes(
        (await chainIds(root._id)).filter((rid) => !rid.equals(update._id)),
        'superseded_by_update',
      );
      await runFanout(update);
      await audit(
        auth,
        'alert.update',
        update,
        `Updated alert (${Object.keys(input)
          .filter((k) => k !== 'confirm')
          .join(', ')}); reached ${update.audience.inside + update.audience.outside}`,
        meta,
      );
      publish(update.toObject(), root.toObject());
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

      root.status = 'cancelled';
      root.cancellation = { type: input.type, reason: input.reason, by: auth.userId, at: now };
      await root.save();
      // Anything not yet sent must never go out now.
      await dropQueuedPushes(await chainIds(root._id), 'alert_cancelled');

      const defaults: Record<string, { title: LocalizedText; body: LocalizedText }> = {
        all_clear: {
          title: {
            en: `All clear: ${root.title.en}`.slice(0, 120),
            ...(root.title.ne ? { ne: `खतरा टरेको छ: ${root.title.ne}`.slice(0, 120) } : {}),
          },
          body: {
            en: 'The danger has passed. Thank you for staying safe.',
            ne: 'खतरा टरेको छ। सुरक्षित रहनुभएकोमा धन्यवाद।',
          },
        },
        correction: {
          title: {
            en: `Correction: ${root.title.en}`.slice(0, 120),
            ...(root.title.ne ? { ne: `सच्याइएको: ${root.title.ne}`.slice(0, 120) } : {}),
          },
          body: {
            en: 'The earlier alert was withdrawn. You do not need to take any action.',
            ne: 'पहिलेको चेतावनी फिर्ता लिइएको छ। तपाईंले केही गर्नुपर्दैन।',
          },
        },
      };
      const fallback = defaults[input.type] as { title: LocalizedText; body: LocalizedText };
      const notice = await AlertModel.create({
        kind: 'cancellation',
        level: 'info',
        zone: root.zone,
        title: fallback.title,
        body: input.message ?? fallback.body,
        ...(root.areaName ? { areaName: root.areaName } : {}),
        informDistrictCodes: root.informDistrictCodes,
        issuedBy: auth.userId,
        issuedAt: now,
        expiresAt: new Date(now.getTime() + CANCELLATION_VISIBLE_HOURS * 3600_000),
        relatedAlert: root._id,
        status: 'cancelled',
        cancellation: { type: input.type, reason: input.reason, by: auth.userId, at: now },
      });
      // Not marked critical: the all-clear is information, whoever receives it.
      await runFanout(notice);
      await audit(
        auth,
        'alert.cancel',
        root,
        `Cancelled alert (${input.type}): ${input.reason.slice(0, 200)}; told ${notice.audience.inside + notice.audience.outside}`,
        meta,
      );
      publish(notice.toObject(), root.toObject());
      return detail(root);
    },

    // -- citizen-facing (public) ---------------------------------------------------------------

    /** Alerts in force now. Apps use this as the in-app fallback when a push did not arrive. */
    async publicActive(): Promise<PublicAlertDto[]> {
      const roots = await AlertModel.find({
        kind: 'alert',
        status: 'issued',
        expiresAt: trusted({ $gt: ctx.now() }),
      })
        .sort({ issuedAt: -1 })
        .limit(100)
        .lean();
      const order = { critical: 0, advisory: 1, info: 2 } as const;
      return (await publicView(roots)).sort((a, b) => order[a.level] - order[b.level]);
    },

    /** One alert by the id of its original or of any of its updates/cancellation. */
    async publicGet(id: string): Promise<PublicAlertDto> {
      const record = await AlertModel.findById(id).select('relatedAlert').lean();
      const root = record
        ? await AlertModel.findOne({ _id: record.relatedAlert ?? record._id, kind: 'alert' }).lean()
        : null;
      if (!root) throw new NotFoundError('Alert not found', 'ALERT_NOT_FOUND');
      return (await publicView([root]))[0]!;
    },

    // -- background work -----------------------------------------------------------------------

    /**
     * Run periodically (see jobs/scheduler.ts):
     *  1. re-runs fan-outs that died half-way;
     *  2. processes expiry: marks the alert, stops pushes not yet sent, tells dashboards/apps.
     * Expiry sends no push: an "alert expired" notification would be noise; apps drop expired
     * alerts themselves (every push carries `expiresAt`, and FCM's TTL stops late delivery).
     */
    async sweep(): Promise<{ fanoutsRetried: number; expired: number }> {
      const now = ctx.now();
      let fanoutsRetried = 0;
      const stuck = await AlertModel.find({
        'fanout.status': 'pending',
        issuedAt: trusted({ $lte: new Date(now.getTime() - FANOUT_RETRY_AFTER_MS) }),
        'fanout.attempts': trusted({ $lt: FANOUT_MAX_ATTEMPTS }),
      })
        .sort({ issuedAt: 1 })
        .limit(20);
      for (const record of stuck) {
        const root = record.relatedAlert
          ? await AlertModel.findById(record.relatedAlert).select('status expiresAt').lean()
          : record;
        const stillLive =
          record.kind === 'cancellation' ||
          (root && root.status === 'issued' && root.expiresAt > now);
        if (!stillLive) {
          record.fanout.status = 'done';
          record.fanout.lastError = 'skipped: alert no longer active';
          await record.save();
          continue;
        }
        await runFanout(record);
        fanoutsRetried += 1;
      }

      let expired = 0;
      const due = await AlertModel.find({
        kind: 'alert',
        status: 'issued',
        expiredAt: trusted({ $exists: false }),
        expiresAt: trusted({ $lte: now }),
      })
        .limit(200)
        .lean();
      for (const root of due) {
        // Claim the expiry so that only one instance processes it.
        const claimed = await AlertModel.updateOne(
          { _id: root._id, expiredAt: trusted({ $exists: false }) },
          { $set: { expiredAt: now } },
        );
        if (claimed.modifiedCount !== 1) continue;
        expired += 1;
        await dropQueuedPushes(await chainIds(root._id), 'alert_expired');
        await recordAudit({
          action: 'alert.expire',
          target: { type: 'Alert', id: root._id },
          summary: `Alert expired at ${root.expiresAt.toISOString()}`,
        });
        publish(root, root, 'expired');
      }
      return { fanoutsRetried, expired };
    },
  };
}

export type AlertsService = ReturnType<typeof createAlertsService>;
