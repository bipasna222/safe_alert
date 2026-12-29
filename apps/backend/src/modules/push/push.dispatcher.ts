import { randomUUID } from 'node:crypto';
import { Types, trusted, type AnyBulkWriteOperation } from 'mongoose';
import type { TokenMessage } from 'firebase-admin/messaging';
import type { Logger } from 'pino';
import { AlertModel } from '../alerts/alert.model.js';
import { DeviceTokenModel } from '../notifications/deviceToken.model.js';
import { NotificationModel, type INotification } from '../notifications/notification.model.js';
import type { RealtimeHub } from '../realtime/realtime.hub.js';
import { rooms } from '../realtime/realtime.hub.js';
import { AffectedAreaModel } from '../zones/affectedArea.model.js';
import { buildAlertPush } from './alertPayload.js';
import { MAX_BATCH, type PushOutcome, type PushSender } from './push.sender.js';
import { pushStatsForAlerts } from './push.stats.js';

/** How long one dispatcher owns claimed rows; after that a crashed run's rows are picked up again. */
export const CLAIM_MS = 2 * 60_000;
const BACKOFF_BASE_MS = 15_000;
const BACKOFF_MAX_MS = 10 * 60_000;
/** One drain() stops after this long so a scheduler tick never runs unbounded. */
const DRAIN_BUDGET_MS = 25_000;

/** Exponential backoff with ±20 % jitter so retries from many devices do not arrive together. */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(BACKOFF_BASE_MS * 2 ** Math.max(0, attempt - 1), BACKOFF_MAX_MS);
  return Math.round(base * (0.8 + random() * 0.4));
}

/** Why a queued push was not sent (stored in `lastError`, shown to officials as counts). */
export const DROP_REASONS = {
  deviceInactive: 'device_inactive',
  alertMissing: 'alert_missing',
  cancelled: 'alert_cancelled',
  superseded: 'superseded_by_update',
  expired: 'alert_expired',
  tokenInvalid: 'token_invalid',
} as const;

export interface DispatchResult {
  claimed: number;
  sent: number;
  retrying: number;
  failed: number;
  dropped: number;
}

export interface PushDispatcherDeps {
  sender: PushSender;
  realtime: RealtimeHub;
  logger: Logger;
  now: () => Date;
  maxAttempts: number;
  iosCriticalAlertsEntitled: boolean;
}

type Row = INotification & { _id: Types.ObjectId };

/**
 * Sends queued push rows (NotificationModel, channel `push`).
 *
 * Safe to run on several API instances at once: rows are claimed atomically with a random
 * token, and only the claimer sends them. A process that dies mid-send leaves rows `sending`
 * with an expired claim; the next run re-claims them (FCM may then deliver twice — the device
 * collapses both into one notification because they share the alert's tag/collapse id).
 */
export function createPushDispatcher(deps: PushDispatcherDeps) {
  let running: Promise<DispatchResult> | null = null;

  const dueFilter = (now: Date) => ({
    channel: 'push' as const,
    $or: [
      { status: 'queued' as const, nextAttemptAt: trusted({ $lte: now }) },
      { status: 'sending' as const, claimedUntil: trusted({ $lte: now }) },
    ],
  });

  async function claim(): Promise<Row[]> {
    const now = deps.now();
    const candidates = await NotificationModel.find(dueFilter(now))
      .sort({ priority: 1, nextAttemptAt: 1 })
      .limit(MAX_BATCH)
      .select('_id')
      .lean();
    if (candidates.length === 0) return [];
    const claimToken = randomUUID();
    await NotificationModel.updateMany(
      { _id: trusted({ $in: candidates.map((c) => c._id) }), ...dueFilter(now) },
      {
        $set: {
          status: 'sending',
          claimToken,
          claimedUntil: new Date(now.getTime() + CLAIM_MS),
        },
      },
    );
    return NotificationModel.find({ claimToken }).lean<Row[]>();
  }

  async function processBatch(batch: Row[]): Promise<DispatchResult> {
    const now = deps.now();
    const result: DispatchResult = {
      claimed: batch.length,
      sent: 0,
      retrying: 0,
      failed: 0,
      dropped: 0,
    };
    const recordIds = [...new Set(batch.map((r) => String(r.related?.id)))];
    const [devices, records] = await Promise.all([
      DeviceTokenModel.find({ _id: trusted({ $in: batch.map((r) => r.device) }) })
        .select('fcmToken platform isActive invalidatedAt permissions')
        .lean(),
      AlertModel.find({ _id: trusted({ $in: recordIds }) }).lean(),
    ]);
    const rootIds = [...new Set(records.map((r) => String(r.relatedAlert ?? r._id)))];
    const [roots, latestUpdates, zones] = await Promise.all([
      AlertModel.find({ _id: trusted({ $in: rootIds }) })
        .select('status expiresAt')
        .lean(),
      AlertModel.aggregate<{ _id: Types.ObjectId; at: Date }>([
        {
          $match: {
            relatedAlert: { $in: rootIds.map((id) => new Types.ObjectId(id)) },
            kind: 'update',
          },
        },
        { $group: { _id: '$relatedAlert', at: { $max: '$issuedAt' } } },
      ]),
      AffectedAreaModel.find({
        _id: trusted({ $in: [...new Set(records.map((r) => String(r.zone)))] }),
      })
        .select('hazardType')
        .lean(),
    ]);
    const deviceById = new Map(devices.map((d) => [String(d._id), d]));
    const recordById = new Map(records.map((r) => [String(r._id), r]));
    const rootById = new Map(roots.map((r) => [String(r._id), r]));
    const latestUpdateAt = new Map(latestUpdates.map((u) => [String(u._id), u.at]));
    const hazardByZone = new Map(zones.map((z) => [String(z._id), z.hazardType]));

    const ops: AnyBulkWriteOperation<INotification>[] = [];
    const finish = (row: Row, set: Partial<INotification>, unset: string[] = []) =>
      ops.push({
        updateOne: {
          filter: { _id: row._id },
          update: {
            $set: set,
            $unset: Object.fromEntries(['claimToken', 'claimedUntil', ...unset].map((k) => [k, 1])),
          },
        },
      });
    const drop = (row: Row, reason: string) => {
      result.dropped += 1;
      finish(row, { status: 'dropped', lastError: reason });
    };

    const outgoing: { row: Row; message: TokenMessage }[] = [];
    for (const row of batch) {
      const device = row.device ? deviceById.get(String(row.device)) : undefined;
      const record = row.related ? recordById.get(String(row.related.id)) : undefined;
      if (!device || !device.isActive || device.invalidatedAt) {
        drop(row, DROP_REASONS.deviceInactive);
        continue;
      }
      if (!record) {
        drop(row, DROP_REASONS.alertMissing);
        continue;
      }
      const rootId = String(record.relatedAlert ?? record._id);
      const root = rootById.get(rootId);
      if (record.kind !== 'cancellation') {
        // Never sound an alarm that has already been called off…
        if (!root || root.status === 'cancelled') {
          drop(row, DROP_REASONS.cancelled);
          continue;
        }
        // …or let a delayed original overwrite a newer update on the device (same tag).
        const newest = latestUpdateAt.get(rootId);
        if (newest && newest > record.issuedAt) {
          drop(row, DROP_REASONS.superseded);
          continue;
        }
      }
      const hazardType = hazardByZone.get(String(record.zone));
      const message = buildAlertPush({
        token: device.fcmToken,
        platform: device.platform,
        criticalAlertsPermission: device.permissions?.criticalAlerts ?? 'not_determined',
        iosCriticalAlertsEntitled: deps.iosCriticalAlertsEntitled,
        record: {
          id: String(record._id),
          rootId,
          kind: record.kind,
          level: record.level,
          issuedAt: record.issuedAt,
          expiresAt:
            record.kind === 'cancellation'
              ? record.expiresAt
              : (root?.expiresAt ?? record.expiresAt),
          zoneId: String(record.zone),
          ...(hazardType ? { hazardType } : {}),
        },
        audience: row.audience === 'inside_zone' ? 'inside_zone' : 'outside_zone',
        title: row.title,
        body: row.body,
        notificationType: row.type,
        ...(row.inboxEntry ? { inboxEntryId: String(row.inboxEntry) } : {}),
        deliveryId: String(row._id),
        now,
      });
      if (!message) {
        drop(row, DROP_REASONS.expired);
        continue;
      }
      outgoing.push({ row, message });
    }

    let outcomes: PushOutcome[] = [];
    if (outgoing.length > 0) {
      try {
        outcomes = await deps.sender.sendBatch(outgoing.map((o) => o.message));
      } catch (error) {
        deps.logger.warn({ err: error }, 'push sender threw; batch will be retried');
        outcomes = outgoing.map(() => ({
          ok: false as const,
          code: 'sender_exception',
          message: 'sender threw',
          retryable: true,
          tokenInvalid: false,
        }));
      }
    }

    const deadDevices: Types.ObjectId[] = [];
    outgoing.forEach(({ row }, index) => {
      const outcome = outcomes[index];
      const attempts = (row.attempts ?? 0) + 1;
      if (outcome?.ok) {
        result.sent += 1;
        finish(
          row,
          { status: 'sent', sentAt: now, providerMessageId: outcome.messageId, attempts },
          ['lastError'],
        );
        return;
      }
      const failure = outcome ?? {
        ok: false as const,
        code: 'no_outcome',
        message: 'sender returned no outcome',
        retryable: true,
        tokenInvalid: false,
      };
      const lastError = `${failure.code}: ${failure.message}`.slice(0, 300);
      if (failure.tokenInvalid) {
        result.dropped += 1;
        deadDevices.push(row.device as Types.ObjectId);
        finish(row, {
          status: 'dropped',
          lastError: `${DROP_REASONS.tokenInvalid}: ${failure.code}`,
          attempts,
        });
      } else if (failure.retryable && attempts < deps.maxAttempts) {
        result.retrying += 1;
        finish(row, {
          status: 'queued',
          attempts,
          lastError,
          nextAttemptAt: new Date(now.getTime() + backoffMs(attempts)),
        });
      } else {
        result.failed += 1;
        finish(row, { status: 'failed', attempts, lastError });
      }
    });

    if (ops.length > 0) await NotificationModel.bulkWrite(ops, { ordered: false });
    if (deadDevices.length > 0) {
      // The token is dead for every alert, not just this one: retire it and its other pushes.
      await DeviceTokenModel.updateMany(
        { _id: trusted({ $in: deadDevices }) },
        { $set: { invalidatedAt: now, isActive: false } },
      );
      await NotificationModel.updateMany(
        { channel: 'push', device: trusted({ $in: deadDevices }), status: 'queued' },
        { $set: { status: 'dropped', lastError: DROP_REASONS.tokenInvalid } },
      );
      deps.logger.info({ count: deadDevices.length }, 'retired invalid FCM tokens');
    }

    await publishProgress(rootIds);
    return result;
  }

  async function publishProgress(rootIds: string[]): Promise<void> {
    if (rootIds.length === 0) return;
    const stats = await pushStatsForAlerts(rootIds);
    for (const [alertId, push] of stats) {
      deps.realtime.emit('government', rooms.gov, 'alert:delivery', {
        alertId,
        push: {
          queued: push.queued + push.sending,
          sent: push.sent,
          delivered: push.delivered,
          failed: push.failed,
          dropped: push.dropped,
        },
      });
    }
  }

  async function drainOnce(): Promise<DispatchResult> {
    const total: DispatchResult = { claimed: 0, sent: 0, retrying: 0, failed: 0, dropped: 0 };
    const started = Date.now();
    for (;;) {
      const batch = await claim();
      if (batch.length === 0) break;
      const r = await processBatch(batch);
      for (const key of Object.keys(total) as (keyof DispatchResult)[]) total[key] += r[key];
      if (Date.now() - started > DRAIN_BUDGET_MS) break;
    }
    return total;
  }

  return {
    /**
     * Sends everything that is due now. Concurrent calls in one process share a single run;
     * across processes the claim makes them cooperate.
     */
    drain(): Promise<DispatchResult> {
      if (!running) {
        running = drainOnce().finally(() => {
          running = null;
        });
      }
      return running;
    },
  };
}

export type PushDispatcher = ReturnType<typeof createPushDispatcher>;
