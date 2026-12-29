import type { Request, Response } from 'express';
import { requireAuth } from '../../middleware/authenticate.js';
import { getValidated } from '../../middleware/validate.js';
import { clientMeta, sendSuccess } from '../../utils/http.js';
import { auditReadService } from './audit.read.service.js';
import type { listAuditQuerySchema } from './audit.validation.js';

export const auditController = {
  list: async (req: Request, res: Response): Promise<void> => {
    const query = getValidated<typeof listAuditQuerySchema>(req, 'query');
    const page = await auditReadService.list(requireAuth(req), query, clientMeta(req));
    sendSuccess(res, page.items, { meta: page.meta });
  },
};
