import type { Request, Response } from 'express';
import { ValidationError } from '../../errors/AppError.js';
import { requireAuth } from '../../middleware/authenticate.js';
import { getValidated } from '../../middleware/validate.js';
import { sendSuccess, type idParamsSchema } from '../../utils/http.js';
import { idempotencyKeySchema } from '../../utils/validation.js';
import type { ReportsService } from './reports.service.js';
import type {
  createDisasterReportBodySchema,
  createPoliceReportBodySchema,
  listMyDisasterReportsQuerySchema,
  listMyPoliceReportsQuerySchema,
  respondBodySchema,
  sosBodySchema,
} from './reports.validation.js';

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

/** 201 for a new report; 200 + `Idempotent-Replayed: true` when a retry hit an existing one. */
function sendCreated(res: Response, result: { report: unknown; replayed: boolean }): void {
  if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
  sendSuccess(res, result.report, { status: result.replayed ? 200 : 201 });
}

export function createReportsController(reports: ReportsService) {
  return {
    createDisaster: async (req: Request, res: Response): Promise<void> => {
      const body = getValidated<typeof createDisasterReportBodySchema>(req, 'body');
      sendCreated(res, await reports.createDisaster(requireAuth(req), body, idempotencyKey(req)));
    },
    createPolice: async (req: Request, res: Response): Promise<void> => {
      const body = getValidated<typeof createPoliceReportBodySchema>(req, 'body');
      sendCreated(res, await reports.createPolice(requireAuth(req), body, idempotencyKey(req)));
    },
    createSos: async (req: Request, res: Response): Promise<void> => {
      const body = getValidated<typeof sosBodySchema>(req, 'body');
      sendCreated(res, await reports.createSos(requireAuth(req), body, idempotencyKey(req)));
    },
    listDisaster: async (req: Request, res: Response): Promise<void> => {
      const page = await reports.listDisaster(
        requireAuth(req),
        getValidated<typeof listMyDisasterReportsQuerySchema>(req, 'query'),
      );
      sendSuccess(res, page.items, { meta: page.meta });
    },
    listPolice: async (req: Request, res: Response): Promise<void> => {
      const page = await reports.listPolice(
        requireAuth(req),
        getValidated<typeof listMyPoliceReportsQuerySchema>(req, 'query'),
      );
      sendSuccess(res, page.items, { meta: page.meta });
    },
    getDisaster: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await reports.getDisaster(
          requireAuth(req),
          getValidated<typeof idParamsSchema>(req, 'params').id,
        ),
      );
    },
    getPolice: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await reports.getPolice(
          requireAuth(req),
          getValidated<typeof idParamsSchema>(req, 'params').id,
        ),
      );
    },
    cancelDisaster: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await reports.cancelDisaster(
          requireAuth(req),
          getValidated<typeof idParamsSchema>(req, 'params').id,
        ),
      );
    },
    respondDisaster: async (req: Request, res: Response): Promise<void> => {
      const { id } = getValidated<typeof idParamsSchema>(req, 'params');
      const body = getValidated<typeof respondBodySchema>(req, 'body');
      sendSuccess(res, await reports.respondDisaster(requireAuth(req), id, body));
    },
  };
}
