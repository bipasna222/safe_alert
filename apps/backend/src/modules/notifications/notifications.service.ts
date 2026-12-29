import { trusted, type QueryFilter, type Types } from 'mongoose';
import { NotFoundError } from '../../errors/AppError.js';
import { paginate, type Page } from '../../utils/pagination.js';
import { toNotificationDto } from './notifications.dto.js';
import {
  NotificationModel,
  type INotification,
  type NotificationType,
} from './notification.model.js';
import type { z } from 'zod';
import type {
  listNotificationsQuerySchema,
  receiptBodySchema,
} from './notifications.validation.js';
import type { notificationSchema } from './notifications.dto.js';

/**
 * Notification inbox. Records are created with `notifyUser` by other modules (report
 * verified, case assigned, …) and by the alert fan-out. Emergency alerts are also pushed
 * through FCM (see modules/push); other notifications are in-app inbox entries.
 */

export interface NotifyInput {
  user: Types.ObjectId;
  type: Exclude<
    NotificationType,
    'alert_critical' | 'alert_advisory' | 'alert_info' | 'alert_all_clear'
  >;
  title: string;
  body: string;
  related?: INotification['related'];
  priority?: INotification['priority'];
  dedupeKey?: string;
}

/**
 * Creates an in-app notification. A notification must never block or fail the action that
 * triggered it, so errors are swallowed (and reported to the caller via the return value).
 * Titles and bodies must stay free of personal data: lock screens are public.
 */
export async function notifyUser(input: NotifyInput): Promise<boolean> {
  try {
    await NotificationModel.create({
      user: input.user,
      type: input.type,
      channel: 'in_app',
      priority: input.priority ?? 'normal',
      title: input.title,
      body: input.body,
      status: 'delivered',
      deliveredAt: new Date(),
      ...(input.related ? { related: input.related } : {}),
      ...(input.dedupeKey ? { dedupeKey: input.dedupeKey } : {}),
    });
    return true;
  } catch {
    return false;
  }
}

export const notificationsService = {
  async list(
    userId: Types.ObjectId,
    query: z.output<typeof listNotificationsQuerySchema>,
  ): Promise<Page<z.output<typeof notificationSchema>>> {
    const filter: QueryFilter<INotification> = { user: userId, channel: 'in_app' };
    if (query.unread === 'true') filter.readAt = null;
    if (query.unread === 'false') filter.readAt = trusted({ $ne: null });
    if (query.type) filter.type = query.type;
    const page = await paginate(NotificationModel, filter, query, {
      select: {
        type: 1,
        priority: 1,
        audience: 1,
        title: 1,
        body: 1,
        related: 1,
        readAt: 1,
        createdAt: 1,
      },
    });
    return { items: page.items.map(toNotificationDto), meta: page.meta };
  },

  async unreadCount(userId: Types.ObjectId): Promise<number> {
    return NotificationModel.countDocuments({ user: userId, channel: 'in_app', readAt: null });
  },

  async markRead(userId: Types.ObjectId, id: string) {
    const updated = await NotificationModel.findOneAndUpdate(
      { _id: id, user: userId },
      { $set: { readAt: new Date() } },
      { returnDocument: 'after' },
    ).lean();
    if (!updated) throw new NotFoundError('Notification not found', 'NOTIFICATION_NOT_FOUND');
    return toNotificationDto(updated);
  },

  /**
   * Best-effort delivery receipt for a push (`data.deliveryId`). Only the device's owner can
   * report one, and a receipt only ever moves a row forward — it cannot resurrect or hide one.
   * `opened` also marks the matching inbox entry read.
   */
  async receipt(
    userId: Types.ObjectId,
    deliveryId: string,
    input: z.output<typeof receiptBodySchema>,
  ): Promise<{ status: 'recorded' }> {
    const now = new Date();
    const row = await NotificationModel.findOne({ _id: deliveryId, user: userId, channel: 'push' })
      .select('status deliveredAt openedAt inboxEntry')
      .lean();
    if (!row) throw new NotFoundError('Notification not found', 'NOTIFICATION_NOT_FOUND');
    const set: Partial<INotification> = {};
    // A receipt proves arrival even if our record says failed (e.g. FCM accepted it, then we crashed).
    if (row.status !== 'delivered') set.status = 'delivered';
    if (!row.deliveredAt) set.deliveredAt = now;
    if (input.event === 'opened' && !row.openedAt) set.openedAt = now;
    if (Object.keys(set).length > 0) {
      await NotificationModel.updateOne(
        { _id: row._id },
        { $set: set, $unset: { claimToken: 1, claimedUntil: 1 } },
      );
    }
    if (input.event === 'opened' && row.inboxEntry) {
      await NotificationModel.updateOne(
        { _id: row.inboxEntry, user: userId, readAt: null },
        { $set: { readAt: now } },
      );
    }
    return { status: 'recorded' };
  },

  async markAllRead(userId: Types.ObjectId): Promise<number> {
    const result = await NotificationModel.updateMany(
      { user: userId, channel: 'in_app', readAt: null },
      { $set: { readAt: new Date() } },
    );
    return result.modifiedCount;
  },
};
