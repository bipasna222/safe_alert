import { z } from 'zod';
import type { Request, Response } from 'express';
import type { RouteSpec } from '../../openapi/registry.js';
import { okBody } from '../../openapi/schemas.js';
import { sendSuccess } from '../../utils/http.js';
import type { createStatsService } from './stats.service.js';

const statsSchema = z
  .object({
    reports: z.object({
      total: z.number().int(),
      pending: z.number().int(),
      verified: z.number().int(),
      rejected: z.number().int(),
      resolved: z.number().int(),
      duplicate: z.number().int(),
      cancelled: z.number().int(),
      byStatus: z.record(z.string(), z.number().int()),
    }),
    reportsPerDay: z
      .array(z.object({ date: z.string(), count: z.number().int() }))
      .meta({ description: 'Last 14 days, Asia/Kathmandu calendar days' }),
    zones: z.object({
      active: z.number().int(),
      pendingApproval: z.number().int(),
      drafts: z.number().int(),
    }),
    alerts: z.object({ active: z.number().int(), last24Hours: z.number().int() }),
    generatedAt: z.string(),
  })
  .meta({ id: 'DashboardStats' });

export function statsRoutes(stats: ReturnType<typeof createStatsService>): RouteSpec[] {
  const get = async (_req: Request, res: Response): Promise<void> => {
    sendSuccess(res, await stats.get());
  };
  return [
    {
      method: 'get',
      path: '/gov/stats',
      operationId: 'dashboardStats',
      summary: 'Dashboard statistics',
      description:
        '`pending` = submitted + under review + awaiting information. `resolved` = verified incidents an official later marked as over.',
      tags: ['Government verification'],
      access: { type: 'permission', permission: 'dashboard:read' },
      responses: {
        200: {
          description: 'Counts only',
          schema: statsSchema,
          example: okBody({
            reports: {
              total: 120,
              pending: 14,
              verified: 60,
              rejected: 18,
              resolved: 25,
              duplicate: 3,
              cancelled: 0,
              byStatus: {
                submitted: 9,
                under_review: 4,
                needs_info: 1,
                verified: 60,
                rejected: 18,
                resolved: 25,
                duplicate: 3,
              },
            },
            reportsPerDay: [
              { date: '2026-12-28', count: 7 },
              { date: '2026-12-29', count: 11 },
            ],
            zones: { active: 3, pendingApproval: 1, drafts: 2 },
            alerts: { active: 2, last24Hours: 2 },
            generatedAt: '2026-12-29T10:15:00.000Z',
          }),
        },
      },
      handler: get,
    },
  ];
}
