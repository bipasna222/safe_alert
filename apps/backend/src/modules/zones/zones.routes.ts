import type { RouteSpec } from '../../openapi/registry.js';
import { okBody } from '../../openapi/schemas.js';
import { idParamsSchema } from '../../utils/http.js';
import * as controller from './zones.controller.js';
import { publicZoneSchema } from './zones.dto.js';
import { listActiveZonesQuerySchema } from './zones.validation.js';

const exampleZone = {
  id: '6772a1f2c4e1b2a3d4e5f6c3',
  lineage: '6772a1f2c4e1b2a3d4e5f6c3',
  version: 1,
  title: 'Bagmati river flood zone',
  hazardType: 'flood',
  severity: 'high',
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [85.3, 27.68],
        [85.34, 27.68],
        [85.34, 27.72],
        [85.3, 27.72],
        [85.3, 27.68],
      ],
    ],
  },
  areaKm2: 17.6,
  validFrom: '2026-12-29T06:00:00.000Z',
  validUntil: '2026-12-30T06:00:00.000Z',
  approvedAt: '2026-12-29T06:05:00.000Z',
};

/**
 * Public, unauthenticated, read-only: approved affected areas are public safety information
 * (SRS permission matrix §3.2, note 4). Staff-side zone operations (draft, submit, approve,
 * lift) require authentication and arrive in a later chunk.
 */
export function zonesRoutes(): RouteSpec[] {
  return [
    {
      method: 'get',
      path: '/zones/active',
      operationId: 'listActiveZones',
      summary: 'List active danger zones',
      description:
        'Approved zones that are currently valid. Drafts and expired zones never appear. Pass `lng` and `lat` together to get only the zones containing that point ("am I in a danger zone?").',
      tags: ['Zones'],
      access: { type: 'public' },
      request: { query: listActiveZonesQuerySchema },
      responses: {
        200: {
          description: 'A page of zones',
          schema: publicZoneSchema,
          paged: true,
          example: okBody([exampleZone], {
            limit: 20,
            count: 1,
            hasMore: false,
            nextCursor: null,
            sortBy: 'approvedAt',
            order: 'desc',
          }),
        },
      },
      handler: controller.listActive,
    },
    {
      method: 'get',
      path: '/zones/active/:id',
      operationId: 'getActiveZone',
      summary: 'Get one active danger zone',
      description: 'Drafts, expired and unknown ids all answer `404 ZONE_NOT_FOUND`.',
      tags: ['Zones'],
      access: { type: 'public' },
      request: { params: idParamsSchema },
      responses: {
        200: { description: 'The zone', schema: publicZoneSchema, example: okBody(exampleZone) },
        404: { description: '`ZONE_NOT_FOUND`' },
      },
      handler: controller.getActive,
    },
  ];
}
