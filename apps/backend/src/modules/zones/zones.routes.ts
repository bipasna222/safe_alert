import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { idParamsSchema } from '../../utils/http.js';
import * as controller from './zones.controller.js';
import { listActiveZonesQuerySchema } from './zones.validation.js';

/**
 * Public, unauthenticated, read-only: approved affected areas are public safety information
 * (SRS permission matrix §3.2, note 4). Every staff-side zone operation (draft, submit,
 * approve, lift) requires authentication and is added in the auth/RBAC chunk.
 */
export function createZonesRouter(): Router {
  const router = Router();
  router.get('/active', validate({ query: listActiveZonesQuerySchema }), controller.listActive);
  router.get('/active/:id', validate({ params: idParamsSchema }), controller.getActive);
  return router;
}
