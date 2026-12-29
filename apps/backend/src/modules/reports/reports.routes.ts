import { z } from 'zod';
import type { RouteLimiters } from '../../middleware/rateLimiter.js';
import type { HeaderDoc, RouteSpec } from '../../openapi/registry.js';
import { okBody } from '../../openapi/schemas.js';
import { idParamsSchema } from '../../utils/http.js';
import { createReportsController } from './reports.controller.js';
import { citizenDisasterReportSchema, citizenPoliceReportSchema } from './reports.dto.js';
import type { ReportsService } from './reports.service.js';
import {
  createDisasterReportBodySchema,
  createPoliceReportBodySchema,
  listMyDisasterReportsQuerySchema,
  listMyPoliceReportsQuerySchema,
  respondBodySchema,
  sosBodySchema,
} from './reports.validation.js';

const idempotencyHeader: HeaderDoc = {
  name: 'Idempotency-Key',
  description:
    'A random id the app generates once per submission and re-sends when it retries after a network failure. A retry returns the original report (`200` + `Idempotent-Replayed: true`) instead of creating a duplicate.',
  example: 'c1a7f0de-2b53-4f43-9c1e-5f0d3a7b9e21',
};

const location = {
  longitude: 85.324,
  latitude: 27.7172,
  accuracyMeters: 12,
  source: 'gps',
  address: 'Near Bagbazar bus stop',
};
const timeline = [
  {
    id: '6772a1f2c4e1b2a3d4e5f7a1',
    status: 'received',
    message: 'Your report was received.',
    createdAt: '2026-12-29T10:15:00.000Z',
  },
];
const incidentPoint = { type: 'Point', coordinates: [85.324, 27.7172] };

const exampleDisaster = {
  id: '6772a1f2c4e1b2a3d4e5f7b2',
  kind: 'disaster',
  category: 'landslide',
  description: 'Landslide blocked the road near the school; two houses damaged.',
  selfSeverity: 'high',
  incidentLocation: incidentPoint,
  accuracyMeters: 12,
  locationSource: 'gps',
  address: 'Near Bagbazar bus stop',
  media: [],
  status: 'received',
  canCancel: true,
  canRespond: false,
  createdAt: '2026-12-29T10:15:00.000Z',
  updatedAt: '2026-12-29T10:15:00.000Z',
};
const examplePolice = {
  id: '6772a1f2c4e1b2a3d4e5f7c3',
  kind: 'police',
  caseNumber: 'PC-2026-000123',
  category: 'theft',
  description: 'My motorbike was stolen outside the Bagbazar market.',
  incidentLocation: incidentPoint,
  accuracyMeters: 12,
  locationSource: 'gps',
  media: [],
  isSos: false,
  status: 'received',
  createdAt: '2026-12-29T10:15:00.000Z',
  updatedAt: '2026-12-29T10:15:00.000Z',
};

const pageMeta = {
  limit: 20,
  count: 1,
  hasMore: false,
  nextCursor: null,
  sortBy: 'createdAt',
  order: 'desc',
};
const noStation = {
  description:
    '`NO_STATION_AVAILABLE`: no station could be found for this location. Show the emergency-number fallback.',
};

export function reportsRoutes(reports: ReportsService, limiters: RouteLimiters): RouteSpec[] {
  const c = createReportsController(reports);
  return [
    {
      method: 'post',
      path: '/reports/disaster',
      operationId: 'createDisasterReport',
      summary: 'Submit a disaster report',
      description:
        'Flood, landslide, earthquake damage, fire and similar. The `location` is the **reported incident point** with its GPS accuracy — it is never turned into an affected area; officials draw and approve danger zones separately. Reporter identity is never shown to other citizens or in public views; officials see a pseudonym.',
      tags: ['Disaster reports'],
      access: { type: 'permission', permission: 'report:create' },
      rateLimit: limiters.report,
      rateLimitAfterAuth: true,
      request: {
        body: createDisasterReportBodySchema,
        headers: [idempotencyHeader],
        bodyExamples: {
          landslide: {
            summary: 'Landslide with GPS',
            value: {
              category: 'landslide',
              description: 'Landslide blocked the road near the school; two houses damaged.',
              selfSeverity: 'high',
              location,
            },
          },
          withMedia: {
            summary: 'With an uploaded photo',
            value: {
              category: 'flood',
              description: 'River overflowing into the lower market.',
              location,
              media: [
                {
                  kind: 'image',
                  publicId: 'safealert/reports/abc123',
                  secureUrl:
                    'https://res.cloudinary.com/demo/image/upload/v1/safealert/reports/abc123.jpg',
                  format: 'jpg',
                  bytes: 183422,
                },
              ],
            },
          },
        },
      },
      responses: {
        201: {
          description: 'Created',
          schema: citizenDisasterReportSchema,
          example: okBody(exampleDisaster),
        },
        200: {
          description:
            'Idempotent replay: the same `Idempotency-Key` was already used; the original report is returned',
        },
      },
      handler: c.createDisaster,
    },
    {
      method: 'post',
      path: '/reports/police',
      operationId: 'createPoliceReport',
      summary: 'Submit a police/incident report',
      description:
        'Creates a police case, routed to the station whose jurisdiction contains the point (otherwise the nearest active station).',
      tags: ['Police reports'],
      access: { type: 'permission', permission: 'report:create' },
      rateLimit: limiters.report,
      rateLimitAfterAuth: true,
      request: {
        body: createPoliceReportBodySchema,
        headers: [idempotencyHeader],
        bodyExamples: {
          theft: {
            summary: 'Theft',
            value: {
              category: 'theft',
              description: 'My motorbike was stolen outside the Bagbazar market.',
              location,
            },
          },
        },
      },
      responses: {
        201: {
          description: 'Created',
          schema: citizenPoliceReportSchema,
          example: okBody(examplePolice),
        },
        503: noStation,
      },
      handler: c.createPolice,
    },
    {
      method: 'post',
      path: '/sos',
      operationId: 'sendSos',
      summary: 'Send an SOS',
      description:
        'One tap, location only. Creates a **critical-priority** police case that appears at the top of the nearest dispatcher’s queue with an acknowledgement deadline of 60 seconds. It has its own, more generous rate limit. The app must still show a one-tap dial option for the national emergency number.',
      tags: ['Police reports'],
      access: { type: 'permission', permission: 'report:create' },
      rateLimit: limiters.sos,
      rateLimitAfterAuth: true,
      request: {
        body: sosBodySchema,
        headers: [idempotencyHeader],
        bodyExamples: { minimal: { summary: 'Location only', value: { location } } },
      },
      responses: {
        201: {
          description: 'Created',
          schema: citizenPoliceReportSchema,
          example: okBody({
            ...examplePolice,
            isSos: true,
            description: 'SOS emergency alert',
            category: 'other',
          }),
        },
        503: noStation,
      },
      handler: c.createSos,
    },
    {
      method: 'get',
      path: '/reports/disaster/mine',
      operationId: 'listMyDisasterReports',
      summary: 'List my disaster reports',
      tags: ['Disaster reports'],
      access: { type: 'permission', permission: 'report:read_own' },
      request: { query: listMyDisasterReportsQuerySchema },
      responses: {
        200: {
          description: 'A page of my reports',
          schema: citizenDisasterReportSchema,
          paged: true,
          example: okBody([exampleDisaster], pageMeta),
        },
      },
      handler: c.listDisaster,
    },
    {
      method: 'get',
      path: '/reports/police/mine',
      operationId: 'listMyPoliceReports',
      summary: 'List my police reports (including SOS)',
      tags: ['Police reports'],
      access: { type: 'permission', permission: 'report:read_own' },
      request: { query: listMyPoliceReportsQuerySchema },
      responses: {
        200: {
          description: 'A page of my reports',
          schema: citizenPoliceReportSchema,
          paged: true,
          example: okBody([examplePolice], pageMeta),
        },
      },
      handler: c.listPolice,
    },
    {
      method: 'get',
      path: '/reports/disaster/:id',
      operationId: 'getMyDisasterReport',
      summary: 'Get one of my disaster reports, with its status timeline',
      description:
        'The timeline holds only reviewed, citizen-facing wording. Someone else’s report answers `404`.',
      tags: ['Disaster reports'],
      access: { type: 'permission', permission: 'report:read_own' },
      request: { params: idParamsSchema },
      responses: {
        200: {
          description: 'The report',
          schema: citizenDisasterReportSchema,
          example: okBody({ ...exampleDisaster, timeline }),
        },
        404: { description: '`REPORT_NOT_FOUND`' },
      },
      handler: c.getDisaster,
    },
    {
      method: 'get',
      path: '/reports/police/:id',
      operationId: 'getMyPoliceReport',
      summary: 'Get one of my police reports, with its status timeline',
      tags: ['Police reports'],
      access: { type: 'permission', permission: 'report:read_own' },
      request: { params: idParamsSchema },
      responses: {
        200: {
          description: 'The report',
          schema: citizenPoliceReportSchema,
          example: okBody({ ...examplePolice, timeline }),
        },
        404: { description: '`REPORT_NOT_FOUND`' },
      },
      handler: c.getPolice,
    },
    {
      method: 'post',
      path: '/reports/disaster/:id/cancel',
      operationId: 'cancelMyDisasterReport',
      summary: 'Cancel my disaster report',
      description:
        'Only before an official starts reviewing it; afterwards `409 REPORT_NOT_CANCELLABLE`.',
      tags: ['Disaster reports'],
      access: { type: 'permission', permission: 'report:cancel_own' },
      request: { params: idParamsSchema, body: z.object({}).strict() },
      responses: {
        200: {
          description: 'Cancelled',
          schema: citizenDisasterReportSchema,
          example: okBody({ ...exampleDisaster, status: 'cancelled', canCancel: false }),
        },
        409: { description: '`REPORT_NOT_CANCELLABLE`' },
      },
      handler: c.cancelDisaster,
    },
    {
      method: 'post',
      path: '/reports/disaster/:id/respond',
      operationId: 'respondToInformationRequest',
      summary: 'Answer an official’s request for more information',
      description:
        'Allowed while `status` is `more_information_needed` (`canRespond`). Moves the report back into review.',
      tags: ['Disaster reports'],
      access: { type: 'permission', permission: 'report:create' },
      request: {
        params: idParamsSchema,
        body: respondBodySchema,
        bodyExamples: {
          answer: {
            summary: 'Answer',
            value: { message: 'The photos are from this morning, taken from the school gate.' },
          },
        },
      },
      responses: {
        200: {
          description: 'Back under review',
          schema: citizenDisasterReportSchema,
          example: okBody({ ...exampleDisaster, status: 'under_review', canRespond: false }),
        },
        409: { description: '`NO_INFORMATION_REQUESTED`' },
      },
      handler: c.respondDisaster,
    },
  ];
}
