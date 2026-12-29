import type { Request, Response } from 'express';
import { requireAuth } from '../../middleware/authenticate.js';
import { getValidated } from '../../middleware/validate.js';
import { clientMeta, sendSuccess, type idParamsSchema } from '../../utils/http.js';
import type { AlertsService } from './alerts.service.js';
import type {
  cancelAlertBodySchema,
  issueAlertBodySchema,
  listAlertsQuerySchema,
  updateAlertBodySchema,
} from './alerts.validation.js';

export function createAlertsController(alerts: AlertsService) {
  const id = (req: Request) => getValidated<typeof idParamsSchema>(req, 'params').id;
  return {
    list: async (req: Request, res: Response): Promise<void> => {
      const page = await alerts.list(getValidated<typeof listAlertsQuerySchema>(req, 'query'));
      sendSuccess(res, page.items, { meta: page.meta });
    },
    get: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(res, await alerts.get(id(req)));
    },
    issue: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await alerts.issue(
          requireAuth(req),
          getValidated<typeof issueAlertBodySchema>(req, 'body'),
          clientMeta(req),
        ),
        { status: 201 },
      );
    },
    update: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await alerts.update(
          requireAuth(req),
          id(req),
          getValidated<typeof updateAlertBodySchema>(req, 'body'),
          clientMeta(req),
        ),
      );
    },
    cancel: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await alerts.cancel(
          requireAuth(req),
          id(req),
          getValidated<typeof cancelAlertBodySchema>(req, 'body'),
          clientMeta(req),
        ),
      );
    },
  };
}
