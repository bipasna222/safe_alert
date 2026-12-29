import { z } from 'zod';
import { ServiceUnavailableError } from '../../errors/AppError.js';
import type { RouteSpec } from '../../openapi/registry.js';
import { okBody } from '../../openapi/schemas.js';
import { sendSuccess } from '../../utils/http.js';

export interface HealthDependencies {
  /** Resolves true when the database answers a ping. Must not throw. */
  checkDatabase: () => Promise<boolean>;
}

/**
 * `/health`       liveness  — the process is up (no dependency checks, never 5xx by design).
 * `/health/ready` readiness — dependencies reachable; 503 tells the load balancer to drain.
 * Neither endpoint reveals versions, hostnames or connection strings, and neither is
 * rate limited (probes must always get through; see app.ts).
 */
export function healthRoutes(deps: HealthDependencies): RouteSpec[] {
  return [
    {
      method: 'get',
      path: '/health',
      operationId: 'liveness',
      summary: 'Liveness probe',
      tags: ['Health'],
      access: { type: 'public' },
      responses: {
        200: {
          description: 'The process is running',
          schema: z.object({ status: z.literal('ok'), uptimeSeconds: z.number().int() }),
          example: okBody({ status: 'ok', uptimeSeconds: 1234 }),
        },
      },
      handler: (_req, res) => {
        sendSuccess(res, { status: 'ok', uptimeSeconds: Math.round(process.uptime()) });
      },
    },
    {
      method: 'get',
      path: '/health/ready',
      operationId: 'readiness',
      summary: 'Readiness probe',
      description:
        'Checks the database. `503 NOT_READY` means the instance should not receive traffic.',
      tags: ['Health'],
      access: { type: 'public' },
      responses: {
        200: {
          description: 'Ready',
          schema: z.object({
            status: z.literal('ready'),
            checks: z.object({ database: z.literal('up') }),
          }),
          example: okBody({ status: 'ready', checks: { database: 'up' } }),
        },
        503: { description: '`NOT_READY`: a dependency is down' },
      },
      handler: async (_req, res) => {
        if (!(await deps.checkDatabase()))
          throw new ServiceUnavailableError('Database is not reachable', 'NOT_READY');
        sendSuccess(res, { status: 'ready', checks: { database: 'up' } });
      },
    },
  ];
}
