import { z } from 'zod';
import type { Request, Response } from 'express';
import type { RouteSpec } from '../../openapi/registry.js';
import { geoPointSchema, isoDate, objectId, okBody } from '../../openapi/schemas.js';
import { requireAuth } from '../../middleware/authenticate.js';
import { getValidated } from '../../middleware/validate.js';
import { clientMeta, idParamsSchema, noStore, sendSuccess } from '../../utils/http.js';
import { ASSIGNMENT_ROLES, ASSIGNMENT_STATUSES } from './assignment.model.js';
import { CASE_PRIORITIES, CASE_STATUSES, POLICE_CASE_CATEGORIES } from './policeCase.model.js';
import type { PoliceOperationsService } from './operations.service.js';
import { TRACKING_POLICY } from './operations.service.js';
import { listOfficerAssignmentsQuerySchema, policeStatsQuerySchema } from './operations.validation.js';

const count = z.number().int();
const policeStatsSchema = z
  .object({
    cases: z.object({
      total: count,
      pending: count.meta({ description: '`new`' }),
      underVerification: count,
      verified: count.meta({ description: '`triaged`' }),
      assigned: count.meta({ description: '`assigned` + `acknowledged`' }),
      inProgress: count.meta({ description: '`en_route` + `on_scene`' }),
      resolved: count.meta({ description: 'Resolved by the officer, awaiting completion' }),
      completed: count.meta({ description: '`closed`' }),
      rejected: count,
      other: count.meta({ description: '`escalated` + `reopened`' }),
      openSos: count,
      byStatus: z.record(z.string(), count),
    }),
    casesPerDay: z.array(z.object({ date: z.string(), count })).meta({ description: 'Last 14 days, Asia/Kathmandu' }),
    officers: z.object({ total: count, onDuty: count, available: count }),
    generatedAt: isoDate,
  })
  .meta({ id: 'PoliceStats' });

const trackingSchema = z
  .object({
    caseId: objectId,
    caseNumber: z.string(),
    caseStatus: z.enum(CASE_STATUSES),
    incidentLocation: geoPointSchema,
    officers: z.array(
      z.object({
        officerId: objectId,
        displayName: z.string(),
        badgeNumber: z.string(),
        role: z.enum(ASSIGNMENT_ROLES),
        assignmentStatus: z.enum(ASSIGNMENT_STATUSES),
        dutyStatus: z.enum(['on_duty', 'off_duty', 'on_leave']),
        location: geoPointSchema.optional().meta({ description: 'Only while on duty and sharing' }),
        locationAt: isoDate.optional(),
        locationAgeSeconds: z.number().int().optional(),
        stale: z.boolean().meta({ description: 'No position, or older than 5 minutes' }),
      }),
    ),
    policy: z.string(),
    retrievedAt: isoDate,
  })
  .meta({ id: 'CaseTracking' });

const officerAssignmentSchema = z
  .object({
    id: objectId,
    role: z.enum(ASSIGNMENT_ROLES),
    status: z.enum(ASSIGNMENT_STATUSES),
    assignedAt: isoDate,
    acknowledgedAt: isoDate.optional(),
    completedAt: isoDate.optional(),
    declinedReason: z.string().optional(),
    case: z.object({
      id: objectId,
      caseNumber: z.string(),
      category: z.enum(POLICE_CASE_CATEGORIES),
      priority: z.enum(CASE_PRIORITIES),
      status: z.enum(CASE_STATUSES),
      isSos: z.boolean(),
    }),
  })
  .meta({ id: 'OfficerAssignment' });

const T = ['Police operations'];

/** Statistics, live tracking during an assignment and assignment history for the police dashboard. */
export function policeOperationsRoutes(ops: PoliceOperationsService): RouteSpec[] {
  const stats = async (req: Request, res: Response) => {
    sendSuccess(res, await ops.stats(requireAuth(req), getValidated<typeof policeStatsQuerySchema>(req, 'query')));
  };
  const tracking = async (req: Request, res: Response) => {
    noStore(res); // live positions must never sit in a cache
    sendSuccess(res, await ops.tracking(requireAuth(req), getValidated<typeof idParamsSchema>(req, 'params').id, clientMeta(req)));
  };
  const history = async (req: Request, res: Response) => {
    const page = await ops.officerAssignments(
      requireAuth(req),
      getValidated<typeof idParamsSchema>(req, 'params').id,
      getValidated<typeof listOfficerAssignmentsQuerySchema>(req, 'query'),
    );
    sendSuccess(res, page.items, { meta: page.meta });
  };
  return [
    {
      method: 'get',
      path: '/police/stats',
      operationId: 'policeStats',
      summary: 'Police dashboard statistics',
      description: 'Case counts by workflow stage and officer availability for your stations. Counts only.',
      tags: T,
      access: { type: 'permission', permission: 'police_dashboard:read' },
      request: { query: policeStatsQuerySchema },
      responses: {
        200: {
          description: 'Counts',
          schema: policeStatsSchema,
          example: okBody({
            cases: { total: 40, pending: 3, underVerification: 2, verified: 4, assigned: 3, inProgress: 5, resolved: 2, completed: 18, rejected: 3, other: 0, openSos: 1, byStatus: { new: 3, under_verification: 2, triaged: 4, assigned: 2, acknowledged: 1, en_route: 3, on_scene: 2, resolved: 2, closed: 18, rejected: 3 } },
            casesPerDay: [{ date: '2026-12-29', count: 6 }],
            officers: { total: 12, onDuty: 7, available: 3 },
            generatedAt: '2026-12-29T10:00:00.000Z',
          }),
        },
      },
      handler: stats,
    },
    {
      method: 'get',
      path: '/police/cases/:id/tracking',
      operationId: 'trackCaseOfficers',
      summary: 'Live position of the officers on an actively assigned case',
      description: `Only while the case is \`assigned\`, \`acknowledged\`, \`en_route\` or \`on_scene\` (\`409 TRACKING_NOT_ACTIVE\` otherwise), only for officers holding an active assignment on it, and only for cases of your stations. ${TRACKING_POLICY} Poll every 10–30 seconds; responses are never cached.`,
      tags: T,
      access: { type: 'permission', permission: 'officer:track' },
      request: { params: idParamsSchema },
      responses: {
        200: {
          description: 'Officer positions for this case',
          schema: trackingSchema,
          example: okBody({
            caseId: '6772a1f2c4e1b2a3d4e5f7c3',
            caseNumber: 'PC-2026-000123',
            caseStatus: 'en_route',
            incidentLocation: { type: 'Point', coordinates: [85.324, 27.7172] },
            officers: [{ officerId: '6772a1f2c4e1b2a3d4e5f9e2', displayName: 'Hari Karki', badgeNumber: 'NP-20871', role: 'primary', assignmentStatus: 'acknowledged', dutyStatus: 'on_duty', location: { type: 'Point', coordinates: [85.31, 27.705] }, locationAt: '2026-12-29T10:29:40.000Z', locationAgeSeconds: 20, stale: false }],
            policy: TRACKING_POLICY,
            retrievedAt: '2026-12-29T10:30:00.000Z',
          }),
        },
        404: { description: '`CASE_NOT_FOUND`' },
        409: { description: '`TRACKING_NOT_ACTIVE`' },
      },
      handler: tracking,
    },
    {
      method: 'get',
      path: '/police/officers/:id/assignments',
      operationId: 'officerAssignmentHistory',
      summary: 'Assignment history of one officer',
      description: 'Every assignment the officer held at your stations — including declined and reassigned ones — newest first.',
      tags: T,
      access: { type: 'permission', permission: 'officer:read_availability' },
      request: { params: idParamsSchema, query: listOfficerAssignmentsQuerySchema },
      responses: {
        200: {
          description: 'A page of assignments',
          schema: officerAssignmentSchema,
          paged: true,
          example: okBody(
            [{ id: '6772a1f2c4e1b2a3d4e5f8d1', role: 'primary', status: 'completed', assignedAt: '2026-12-29T10:22:00.000Z', acknowledgedAt: '2026-12-29T10:23:00.000Z', completedAt: '2026-12-29T11:00:00.000Z', case: { id: '6772a1f2c4e1b2a3d4e5f7c3', caseNumber: 'PC-2026-000123', category: 'theft', priority: 'medium', status: 'closed', isSos: false } }],
            { limit: 20, count: 1, hasMore: false, nextCursor: null, sortBy: 'assignedAt', order: 'desc' },
          ),
        },
        404: { description: '`OFFICER_NOT_FOUND` (also for officers outside your stations)' },
      },
      handler: history,
    },
  ];
}
