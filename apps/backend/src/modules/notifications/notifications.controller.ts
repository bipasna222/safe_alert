import type { Request, Response } from 'express';
import { requireAuth } from '../../middleware/authenticate.js';
import { getValidated } from '../../middleware/validate.js';
import { sendSuccess, type idParamsSchema } from '../../utils/http.js';
import { notificationsService } from './notifications.service.js';
import type {
  listNotificationsQuerySchema,
  receiptBodySchema,
} from './notifications.validation.js';

export const notificationsController = {
  list: async (req: Request, res: Response): Promise<void> => {
    const query = getValidated<typeof listNotificationsQuerySchema>(req, 'query');
    const page = await notificationsService.list(requireAuth(req).userId, query);
    sendSuccess(res, page.items, { meta: page.meta });
  },
  unreadCount: async (req: Request, res: Response): Promise<void> => {
    sendSuccess(res, { unread: await notificationsService.unreadCount(requireAuth(req).userId) });
  },
  markRead: async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidated<typeof idParamsSchema>(req, 'params');
    sendSuccess(res, await notificationsService.markRead(requireAuth(req).userId, id));
  },
  receipt: async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidated<typeof idParamsSchema>(req, 'params');
    const body = getValidated<typeof receiptBodySchema>(req, 'body');
    sendSuccess(res, await notificationsService.receipt(requireAuth(req).userId, id, body));
  },
  markAllRead: async (req: Request, res: Response): Promise<void> => {
    sendSuccess(res, { marked: await notificationsService.markAllRead(requireAuth(req).userId) });
  },
};
