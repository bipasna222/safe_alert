import { Router, type RequestHandler } from 'express';
import { createHealthRouter, type HealthDependencies } from '../modules/health/health.routes.js';
import { createZonesRouter } from '../modules/zones/zones.routes.js';

/**
 * `/api/v1` router. Health is mounted before the rate limiter so load-balancer probes are
 * never throttled.
 */
export function createApiRouter(
  deps: HealthDependencies & { rateLimiter: RequestHandler },
): Router {
  const router = Router();
  router.use('/health', createHealthRouter(deps));
  router.use(deps.rateLimiter);
  router.use('/zones', createZonesRouter());
  return router;
}
