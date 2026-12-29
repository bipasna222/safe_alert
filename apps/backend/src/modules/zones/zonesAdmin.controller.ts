import type { Request, Response } from 'express';
import { requireAuth } from '../../middleware/authenticate.js';
import { getValidated } from '../../middleware/validate.js';
import { clientMeta, sendSuccess, type idParamsSchema } from '../../utils/http.js';
import type { ZonesAdminService } from './zonesAdmin.service.js';
import type {
  approveZoneBodySchema,
  createZoneBodySchema,
  liftZoneBodySchema,
  listZonesQuerySchema,
  returnZoneBodySchema,
  submitZoneBodySchema,
  updateZoneBodySchema,
} from './zonesAdmin.validation.js';

export function createZonesAdminController(zones: ZonesAdminService) {
  const id = (req: Request) => getValidated<typeof idParamsSchema>(req, 'params').id;
  return {
    list: async (req: Request, res: Response): Promise<void> => {
      const page = await zones.list(getValidated<typeof listZonesQuerySchema>(req, 'query'));
      sendSuccess(res, page.items, { meta: page.meta });
    },
    get: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(res, await zones.get(id(req)));
    },
    create: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await zones.create(
          requireAuth(req),
          getValidated<typeof createZoneBodySchema>(req, 'body'),
          clientMeta(req),
        ),
        { status: 201 },
      );
    },
    update: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await zones.update(
          requireAuth(req),
          id(req),
          getValidated<typeof updateZoneBodySchema>(req, 'body'),
          clientMeta(req),
        ),
      );
    },
    discard: async (req: Request, res: Response): Promise<void> => {
      await zones.discard(requireAuth(req), id(req), clientMeta(req));
      sendSuccess(res, { message: 'Draft discarded' });
    },
    submit: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await zones.submit(
          requireAuth(req),
          id(req),
          getValidated<typeof submitZoneBodySchema>(req, 'body'),
          clientMeta(req),
        ),
      );
    },
    returnToDraft: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await zones.returnToDraft(
          requireAuth(req),
          id(req),
          getValidated<typeof returnZoneBodySchema>(req, 'body'),
          clientMeta(req),
        ),
      );
    },
    approve: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await zones.approve(
          requireAuth(req),
          id(req),
          getValidated<typeof approveZoneBodySchema>(req, 'body'),
          clientMeta(req),
        ),
      );
    },
    amend: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(res, await zones.amend(requireAuth(req), id(req), clientMeta(req)), {
        status: 201,
      });
    },
    lift: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await zones.lift(
          requireAuth(req),
          id(req),
          getValidated<typeof liftZoneBodySchema>(req, 'body'),
          clientMeta(req),
        ),
      );
    },
  };
}
