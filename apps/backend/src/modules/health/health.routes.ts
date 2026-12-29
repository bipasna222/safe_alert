import { Router } from 'express';
import { ServiceUnavailableError } from '../../errors/AppError.js';
import { sendSuccess } from '../../utils/http.js';

export interface HealthDependencies {
  /** Resolves true when the database answers a ping. Must not throw. */
  checkDatabase: () => Promise<boolean>;
}

/**
 * `/health`       liveness  — the process is up (no dependency checks, never 5xx by design).
 * `/health/ready` readiness — dependencies reachable; 503 tells the load balancer to drain.
 * Neither endpoint reveals versions, hostnames or connection strings.
 */
export function createHealthRouter(deps: HealthDependencies): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    sendSuccess(res, { status: 'ok', uptimeSeconds: Math.round(process.uptime()) });
  });

  router.get('/ready', async (_req, res) => {
    const database = await deps.checkDatabase();
    if (!database) throw new ServiceUnavailableError('Database is not reachable', 'NOT_READY');
    sendSuccess(res, { status: 'ready', checks: { database: 'up' } });
  });

  return router;
}
