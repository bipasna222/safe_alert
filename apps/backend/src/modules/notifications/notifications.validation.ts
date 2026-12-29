import { z } from 'zod';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { NOTIFICATION_TYPES } from './notification.model.js';

export const NOTIFICATION_SORT_FIELDS = ['createdAt'] as const;

export const listNotificationsQuerySchema = paginationQuerySchema(NOTIFICATION_SORT_FIELDS, {
  sortBy: 'createdAt',
  order: 'desc',
})
  .extend({
    unread: z.enum(['true', 'false']).optional().meta({ description: '`true` = only unread' }),
    type: z.enum(NOTIFICATION_TYPES).optional(),
  })
  .strict();

export const receiptBodySchema = z
  .object({
    event: z.enum(['received', 'opened']).meta({
      description:
        '`received`: the app got the push (foreground, or a background handler ran). `opened`: the person tapped it or saw it in the app.',
    }),
  })
  .strict();
