import type { RouteSpec } from '../../openapi/registry.js';
import { okBody } from '../../openapi/schemas.js';
import { auditController as c } from './audit.controller.js';
import { auditEntrySchema } from './audit.dto.js';
import { listAuditQuerySchema } from './audit.validation.js';

export function auditRoutes(): RouteSpec[] {
  return [
    {
      method: 'get',
      path: '/audit-logs',
      operationId: 'listAuditLogs',
      summary: 'Read the audit log of your organisation',
      description:
        'Government Admin: government staff and police-admin actions plus system events. Police Admin: police staff actions. Entries are append-only and hold identifiers and short summaries, never personal data. Reading the log is itself recorded as `audit.view`.',
      tags: ['Audit'],
      access: { type: 'permission', permission: 'audit:read' },
      request: { query: listAuditQuerySchema },
      responses: {
        200: {
          description: 'A page of audit entries, newest first',
          schema: auditEntrySchema,
          paged: true,
          example: okBody(
            [
              {
                id: '6772a1f2c4e1b2a3d4e5f6f6',
                action: 'staff.create',
                actor: { id: '6772a1f2c4e1b2a3d4e5f601', role: 'police_admin' },
                target: { type: 'User', id: '6772a1f2c4e1b2a3d4e5f6e5' },
                summary: 'Created dispatcher account',
                outcome: 'success',
                requestId: '3f1c6a52-0f6e-4a3a-9d7e-3b6f3d1f6a11',
                createdAt: '2026-12-29T10:15:00.000Z',
              },
            ],
            {
              limit: 20,
              count: 1,
              hasMore: false,
              nextCursor: null,
              sortBy: 'createdAt',
              order: 'desc',
            },
          ),
        },
      },
      handler: c.list,
    },
  ];
}
