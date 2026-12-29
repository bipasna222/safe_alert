import { z } from 'zod';
import { isoDate, objectId } from '../../openapi/schemas.js';
import {
  NOTIFICATION_AUDIENCES,
  NOTIFICATION_PRIORITIES,
  NOTIFICATION_TYPES,
  RELATED_MODELS,
} from './notification.model.js';

export const notificationSchema = z
  .object({
    id: objectId,
    type: z.enum(NOTIFICATION_TYPES),
    priority: z.enum(NOTIFICATION_PRIORITIES),
    audience: z.enum(NOTIFICATION_AUDIENCES),
    title: z.string().meta({ example: 'Report update' }),
    body: z.string().meta({ example: 'Your report has been verified by an official.' }),
    related: z.object({ model: z.enum(RELATED_MODELS), id: objectId }).optional(),
    readAt: isoDate.optional(),
    createdAt: isoDate,
  })
  .meta({ id: 'Notification' });

interface NotificationLean {
  _id: { toString(): string };
  type: (typeof NOTIFICATION_TYPES)[number];
  priority: (typeof NOTIFICATION_PRIORITIES)[number];
  audience: (typeof NOTIFICATION_AUDIENCES)[number];
  title: string;
  body: string;
  related?: { model: (typeof RELATED_MODELS)[number]; id: { toString(): string } } | undefined;
  readAt?: Date | undefined;
  createdAt: Date;
}

export function toNotificationDto(doc: NotificationLean): z.output<typeof notificationSchema> {
  return {
    id: String(doc._id),
    type: doc.type,
    priority: doc.priority,
    audience: doc.audience,
    title: doc.title,
    body: doc.body,
    ...(doc.related ? { related: { model: doc.related.model, id: String(doc.related.id) } } : {}),
    ...(doc.readAt ? { readAt: doc.readAt.toISOString() } : {}),
    createdAt: doc.createdAt.toISOString(),
  };
}
