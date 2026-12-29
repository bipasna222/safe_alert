import { z } from 'zod';
import type { RouteSpec } from '../../openapi/registry.js';
import { okBody } from '../../openapi/schemas.js';
import { idParamsSchema } from '../../utils/http.js';
import { notificationsController as c } from './notifications.controller.js';
import { notificationSchema } from './notifications.dto.js';
import { listNotificationsQuerySchema, receiptBodySchema } from './notifications.validation.js';

const example = {
  id: '6772a1f2c4e1b2a3d4e5f6a1',
  type: 'report_status',
  priority: 'normal',
  audience: 'not_applicable',
  title: 'Report update',
  body: 'Your report has been verified by an official.',
  related: { model: 'DisasterReport', id: '6772a1f2c4e1b2a3d4e5f6b2' },
  createdAt: '2026-12-29T10:15:00.000Z',
};

export function notificationsRoutes(): RouteSpec[] {
  return [
    {
      method: 'post',
      path: '/notifications/deliveries/:id/receipt',
      operationId: 'recordPushReceipt',
      summary: 'Report that a push arrived or was opened (best effort)',
      description:
        'The app calls this with the push’s `data.deliveryId`. It feeds the officials’ delivery figures. Receipts are optional and undercount: the OS often shows a push without running any app code. Someone else’s delivery is indistinguishable from a missing one (`404`).',
      tags: ['Notifications'],
      access: { type: 'permission', permission: 'notification:read_own' },
      request: {
        params: idParamsSchema,
        body: receiptBodySchema,
        bodyExamples: { opened: { summary: 'Opened', value: { event: 'opened' } } },
      },
      responses: {
        200: {
          description: 'Recorded',
          schema: z.object({ status: z.literal('recorded') }),
          example: okBody({ status: 'recorded' }),
        },
        404: { description: '`NOTIFICATION_NOT_FOUND`' },
      },
      handler: c.receipt,
    },
    {
      method: 'get',
      path: '/notifications',
      operationId: 'listNotifications',
      summary: 'List my notifications',
      description: 'Newest first. Use `unread=true` for the inbox badge view.',
      tags: ['Notifications'],
      access: { type: 'permission', permission: 'notification:read_own' },
      request: { query: listNotificationsQuerySchema },
      responses: {
        200: {
          description: 'A page of notifications',
          schema: notificationSchema,
          paged: true,
          example: okBody([example], {
            limit: 20,
            count: 1,
            hasMore: false,
            nextCursor: null,
            sortBy: 'createdAt',
            order: 'desc',
          }),
        },
      },
      handler: c.list,
    },
    {
      method: 'get',
      path: '/notifications/unread-count',
      operationId: 'countUnreadNotifications',
      summary: 'Number of unread notifications',
      tags: ['Notifications'],
      access: { type: 'permission', permission: 'notification:read_own' },
      responses: {
        200: {
          description: 'Count',
          schema: z.object({ unread: z.number().int() }),
          example: okBody({ unread: 3 }),
        },
      },
      handler: c.unreadCount,
    },
    {
      method: 'post',
      path: '/notifications/read-all',
      operationId: 'markAllNotificationsRead',
      summary: 'Mark all notifications as read',
      tags: ['Notifications'],
      access: { type: 'permission', permission: 'notification:read_own' },
      responses: {
        200: {
          description: 'How many were marked',
          schema: z.object({ marked: z.number().int() }),
          example: okBody({ marked: 3 }),
        },
      },
      handler: c.markAllRead,
    },
    {
      method: 'post',
      path: '/notifications/:id/read',
      operationId: 'markNotificationRead',
      summary: 'Mark one notification as read',
      description: 'Someone else’s notification is indistinguishable from a missing one (`404`).',
      tags: ['Notifications'],
      access: { type: 'permission', permission: 'notification:read_own' },
      request: { params: idParamsSchema },
      responses: {
        200: {
          description: 'Updated notification',
          schema: notificationSchema,
          example: okBody({ ...example, readAt: '2026-12-29T10:20:00.000Z' }),
        },
        404: { description: '`NOTIFICATION_NOT_FOUND`' },
      },
      handler: c.markRead,
    },
  ];
}
