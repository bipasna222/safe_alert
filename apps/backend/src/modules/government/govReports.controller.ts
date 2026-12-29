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
  verifyBodySchema,
} from './govReports.validation.js';

export function createGovReportsController(gov: GovReportsService) {
  const idOf = (req: Request) => getValidated<typeof idParamsSchema>(req, 'params').id;
  return {
    async list(req: Request, res: Response): Promise<void> {
      const page = await gov.list(getValidated<typeof listGovReportsQuerySchema>(req, 'query'));
      sendSuccess(res, page.items, { meta: page.meta });
    },
    async get(req: Request, res: Response): Promise<void> {
      sendSuccess(res, await gov.get(idOf(req)));
    },
    async startReview(req: Request, res: Response): Promise<void> {
      sendSuccess(res, await gov.startReview(requireAuth(req), idOf(req), clientMeta(req)));
    },
    async verify(req: Request, res: Response): Promise<void> {
      sendSuccess(res, await gov.verify(requireAuth(req), idOf(req), getValidated<typeof verifyBodySchema>(req, 'body'), clientMeta(req)));
    },
    async reject(req: Request, res: Response): Promise<void> {
      sendSuccess(res, await gov.reject(requireAuth(req), idOf(req), getValidated<typeof rejectBodySchema>(req, 'body'), clientMeta(req)));
    },
    async requestInfo(req: Request, res: Response): Promise<void> {
      sendSuccess(res, await gov.requestInfo(requireAuth(req), idOf(req), getValidated<typeof requestInfoBodySchema>(req, 'body'), clientMeta(req)));
    },
    async markDuplicate(req: Request, res: Response): Promise<void> {
      sendSuccess(res, await gov.markDuplicate(requireAuth(req), idOf(req), getValidated<typeof duplicateBodySchema>(req, 'body'), clientMeta(req)));
    },
    async revealReporter(req: Request, res: Response): Promise<void> {
      noStore(res);
      sendSuccess(res, await gov.revealReporter(requireAuth(req), idOf(req), getValidated<typeof revealBodySchema>(req, 'body'), clientMeta(req)));
    },
  };
}
