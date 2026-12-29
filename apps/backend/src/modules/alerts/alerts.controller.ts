import type { Request, Response } from 'express';
import { ValidationError } from '../../errors/AppError.js';
import { requireAuth } from '../../middleware/authenticate.js';
import { getValidated } from '../../middleware/validate.js';
import { clientMeta, sendSuccess, type idParamsSchema } from '../../utils/http.js';
import { idempotencyKeySchema } from '../../utils/validation.js';
import type { AlertsService } from './alerts.service.js';
import type {
  cancelAlertBodySchema,
  issueAlertBodySchema,
  listAlertsQuerySchema,
  updateAlertBodySchema,
} from './alerts.validation.js';

/** Reads and validates the optional `Idempotency-Key` header. */
function idempotencyKey(req: Request): string | undefined {
  const raw = req.get('idempotency-key');
  if (raw === undefined) return undefined;
  const parsed = idempotencyKeySchema.safeParse(raw);
  if (!parsed.success) {
    throw new ValidationError('Invalid Idempotency-Key header', [
      {
        location: 'headers',
        path: 'Idempotency-Key',
        message: 'must be 8–100 characters',
        code: 'invalid_idempotency_key',
      },
    ]);
  }
  return parsed.data;
}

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
      const result = await alerts.issue(
        requireAuth(req),
        getValidated<typeof issueAlertBodySchema>(req, 'body'),
        clientMeta(req),
        idempotencyKey(req),
      );
      if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
      sendSuccess(res, result.alert, { status: result.replayed ? 200 : 201 });
    },
    publicActive: async (_req: Request, res: Response): Promise<void> => {
      sendSuccess(res, await alerts.publicActive());
    },
    publicGet: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(res, await alerts.publicGet(id(req)));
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
