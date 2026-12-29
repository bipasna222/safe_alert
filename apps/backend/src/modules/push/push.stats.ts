import { Types, trusted } from 'mongoose';
import { AlertModel } from '../alerts/alert.model.js';
import { NotificationModel } from '../notifications/notification.model.js';

/**
 * Push delivery counts for officials. Counts only: no user, device or token ever leaves here.
 *
 * Meaning of each bucket — worded carefully because it is easy to over-promise:
 *  - `sent`: accepted by FCM. NOT proof the phone showed or sounded anything.
 *  - `delivered`: the app reported receiving it (only possible while the app can run code,
 *    so this undercounts; it is a lower bound).
 *  - `opened`: the person tapped it or the app showed it in the foreground.
 *  - `failed`: gave up after retries. `dropped`: deliberately not sent (dead token, alert
 *    cancelled/expired/superseded before it went out).
 */
export interface PushStats {
  messages: number;
  queued: number;
  sending: number;
  sent: number;
  delivered: number;
  opened: number;
  failed: number;
  dropped: number;
  /** `failed`/`dropped` grouped by reason code. */
  reasons: Record<string, number>;
}

export const emptyPushStats = (): PushStats => ({
  messages: 0,
  queued: 0,
  sending: 0,
  sent: 0,
  delivered: 0,
  opened: 0,
  failed: 0,
  dropped: 0,
  reasons: {},
});

/** Stats per alert RECORD id (original, each update, the cancellation). */
export async function pushStatsForRecords(
  recordIds: Types.ObjectId[],
): Promise<Map<string, PushStats>> {
  const rows = await NotificationModel.aggregate<{
    _id: { record: Types.ObjectId; status: string; reason: string | null };
    n: number;
    opened: number;
  }>([
    { $match: { channel: 'push', 'related.model': 'Alert', 'related.id': { $in: recordIds } } },
    {
      $group: {
        _id: {
          record: '$related.id',
          status: '$status',
          reason: {
            $cond: [
              { $in: ['$status', ['failed', 'dropped']] },
              { $arrayElemAt: [{ $split: [{ $ifNull: ['$lastError', 'unknown'] }, ':'] }, 0] },
              null,
            ],
          },
        },
        n: { $sum: 1 },
        opened: { $sum: { $cond: [{ $ifNull: ['$openedAt', false] }, 1, 0] } },
      },
    },
  ]);
  const out = new Map<string, PushStats>();
  for (const row of rows) {
    const key = String(row._id.record);
    const stats = out.get(key) ?? emptyPushStats();
    stats.messages += row.n;
    stats.opened += row.opened;
    const status = row._id.status as keyof Omit<PushStats, 'messages' | 'reasons' | 'opened'>;
    if (status in stats) stats[status] += row.n;
    if (row._id.reason)
      stats.reasons[row._id.reason] = (stats.reasons[row._id.reason] ?? 0) + row.n;
    out.set(key, stats);
  }
  return out;
}

export function sumPushStats(all: PushStats[]): PushStats {
  const total = emptyPushStats();
  for (const s of all) {
    for (const key of [
      'messages',
      'queued',
      'sending',
      'sent',
      'delivered',
      'opened',
      'failed',
      'dropped',
    ] as const) {
      total[key] += s[key];
    }
    for (const [reason, n] of Object.entries(s.reasons))
      total.reasons[reason] = (total.reasons[reason] ?? 0) + n;
  }
  return total;
}

/** Stats per ROOT alert, summed over the whole chain (original + updates + cancellation). */
export async function pushStatsForAlerts(rootIds: string[]): Promise<Map<string, PushStats>> {
  const ids = rootIds.map((id) => new Types.ObjectId(id));
  const chain = await AlertModel.find({
    $or: [{ _id: trusted({ $in: ids }) }, { relatedAlert: trusted({ $in: ids }) }],
  })
    .select('_id relatedAlert')
    .lean();
  const perRecord = await pushStatsForRecords(chain.map((r) => r._id));
  const out = new Map<string, PushStats>();
  for (const rootId of rootIds) {
    const members = chain.filter((r) => String(r.relatedAlert ?? r._id) === rootId);
    out.set(
      rootId,
      sumPushStats(members.map((m) => perRecord.get(String(m._id)) ?? emptyPushStats())),
    );
  }
  return out;
}
