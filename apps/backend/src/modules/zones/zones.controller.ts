import type { Request, Response } from 'express';
import { getValidated } from '../../middleware/validate.js';
import { sendSuccess, type idParamsSchema } from '../../utils/http.js';
import * as zonesService from './zones.service.js';
import type { listActiveZonesQuerySchema } from './zones.validation.js';

/** Controllers translate HTTP ⇄ service calls; they hold no business rules. */

export async function listActive(req: Request, res: Response): Promise<void> {
  const query = getValidated<typeof listActiveZonesQuerySchema>(req, 'query');
  const page = await zonesService.listActiveZones(query);
  sendSuccess(res, page.items, { meta: page.meta });
}

export async function getActive(req: Request, res: Response): Promise<void> {
  const { id } = getValidated<typeof idParamsSchema>(req, 'params');
  sendSuccess(res, await zonesService.getActiveZone(id));
}
