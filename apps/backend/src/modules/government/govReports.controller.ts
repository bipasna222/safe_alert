import type { Request, Response } from 'express';
import { requireAuth } from '../../middleware/authenticate.js';
import { getValidated } from '../../middleware/validate.js';
import { clientMeta, noStore, sendSuccess, type idParamsSchema } from '../../utils/http.js';
import type { GovReportsService } from './govReports.service.js';
import type {
  duplicateBodySchema,
  listGovReportsQuerySchema,
  rejectBodySchema,
  requestInfoBodySchema,
  revealBodySchema,
  resolveReportBodySchema,
  verifyBodySchema,
} from './govReports.validation.js';

export function createGovReportsController(gov: GovReportsService) {
  const idOf = (req: Request) => getValidated<typeof idParamsSchema>(req, 'params').id;
  return {
    list: async (req: Request, res: Response): Promise<void> => {
      const page = await gov.list(getValidated<typeof listGovReportsQuerySchema>(req, 'query'));
      sendSuccess(res, page.items, { meta: page.meta });
    },
    get: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(res, await gov.get(idOf(req)));
    },
    startReview: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(res, await gov.startReview(requireAuth(req), idOf(req), clientMeta(req)));
    },
    resolve: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await gov.resolve(
          requireAuth(req),
          idOf(req),
          getValidated<typeof resolveReportBodySchema>(req, 'body'),
          clientMeta(req),
        ),
      );
    },
    verify: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await gov.verify(
          requireAuth(req),
          idOf(req),
          getValidated<typeof verifyBodySchema>(req, 'body'),
          clientMeta(req),
        ),
      );
    },
    reject: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await gov.reject(
          requireAuth(req),
          idOf(req),
          getValidated<typeof rejectBodySchema>(req, 'body'),
          clientMeta(req),
        ),
      );
    },
    requestInfo: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await gov.requestInfo(
          requireAuth(req),
          idOf(req),
          getValidated<typeof requestInfoBodySchema>(req, 'body'),
          clientMeta(req),
        ),
      );
    },
    markDuplicate: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await gov.markDuplicate(
          requireAuth(req),
          idOf(req),
          getValidated<typeof duplicateBodySchema>(req, 'body'),
          clientMeta(req),
        ),
      );
    },
    revealReporter: async (req: Request, res: Response): Promise<void> => {
      noStore(res);
      sendSuccess(
        res,
        await gov.revealReporter(
          requireAuth(req),
          idOf(req),
          getValidated<typeof revealBodySchema>(req, 'body'),
          clientMeta(req),
        ),
      );
    },
  };
}
