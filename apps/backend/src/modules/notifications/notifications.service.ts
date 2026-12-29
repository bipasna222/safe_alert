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
import type { listNotificationsQuerySchema } from './notifications.validation.js';
import type { notificationSchema } from './notifications.dto.js';

/**
 * Notification inbox. Records are created with `notifyUser` by other modules (report
 * verified, case assigned, …). Actual push delivery through FCM is a later chunk; today a
 * notification is stored as an in-app inbox entry only.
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

  async markAllRead(userId: Types.ObjectId): Promise<number> {
    const result = await NotificationModel.updateMany(
      { user: userId, channel: 'in_app', readAt: null },
      { $set: { readAt: new Date() } },
    );
    return result.modifiedCount;
  },
};
