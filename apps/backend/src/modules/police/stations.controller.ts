import type { Request, Response } from 'express';
import { requireAuth } from '../../middleware/authenticate.js';
import { getValidated } from '../../middleware/validate.js';
import { clientMeta, sendSuccess, type idParamsSchema } from '../../utils/http.js';
import { stationsService } from './stations.service.js';
import type {
  createStationBodySchema,
  listStationsQuerySchema,
  updateStationBodySchema,
} from './stations.validation.js';

export const stationsController = {
  create: async (req: Request, res: Response): Promise<void> => {
    const body = getValidated<typeof createStationBodySchema>(req, 'body');
    sendSuccess(res, await stationsService.create(requireAuth(req), body, clientMeta(req)), {
      status: 201,
    });
  },
  list: async (req: Request, res: Response): Promise<void> => {
    const page = await stationsService.list(
      getValidated<typeof listStationsQuerySchema>(req, 'query'),
    );
    sendSuccess(res, page.items, { meta: page.meta });
  },
  get: async (req: Request, res: Response): Promise<void> => {
    sendSuccess(
      res,
      await stationsService.get(getValidated<typeof idParamsSchema>(req, 'params').id),
    );
  },
  update: async (req: Request, res: Response): Promise<void> => {
    const { id } = getValidated<typeof idParamsSchema>(req, 'params');
    const body = getValidated<typeof updateStationBodySchema>(req, 'body');
    sendSuccess(res, await stationsService.update(requireAuth(req), id, body, clientMeta(req)));
  },
};
