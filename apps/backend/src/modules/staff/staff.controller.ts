import type { Request, Response } from 'express';
import { requireAuth } from '../../middleware/authenticate.js';
import { getValidated } from '../../middleware/validate.js';
import { clientMeta, noStore, sendSuccess, type idParamsSchema } from '../../utils/http.js';
import type { StaffService } from './staff.service.js';
import type {
  createStaffBodySchema,
  listStaffQuerySchema,
  staffStatusBodySchema,
} from './staff.validation.js';

export function createStaffController(staff: StaffService) {
  return {
    create: async (req: Request, res: Response): Promise<void> => {
      const body = getValidated<typeof createStaffBodySchema>(req, 'body');
      noStore(res); // the response contains a temporary password
      sendSuccess(res, await staff.create(requireAuth(req), body, clientMeta(req)), {
        status: 201,
      });
    },
    list: async (req: Request, res: Response): Promise<void> => {
      const page = await staff.list(
        requireAuth(req),
        getValidated<typeof listStaffQuerySchema>(req, 'query'),
      );
      sendSuccess(res, page.items, { meta: page.meta });
    },
    setStatus: async (req: Request, res: Response): Promise<void> => {
      const { id } = getValidated<typeof idParamsSchema>(req, 'params');
      const body = getValidated<typeof staffStatusBodySchema>(req, 'body');
      sendSuccess(res, await staff.setStatus(requireAuth(req), id, body, clientMeta(req)));
    },
    resetPassword: async (req: Request, res: Response): Promise<void> => {
      const { id } = getValidated<typeof idParamsSchema>(req, 'params');
      noStore(res);
      sendSuccess(res, await staff.resetPassword(requireAuth(req), id, clientMeta(req)));
    },
  };
}
