import type { RouteSpec } from '../../openapi/registry.js';
import { okBody } from '../../openapi/schemas.js';
import { idParamsSchema } from '../../utils/http.js';
import { stationsController as c } from './stations.controller.js';
import { stationSchema } from './stations.dto.js';
import {
  createStationBodySchema,
  listStationsQuerySchema,
  updateStationBodySchema,
} from './stations.validation.js';

const example = {
  id: '6772a1f2c4e1b2a3d4e5f6d4',
  name: 'Bagbazar Police Station',
  code: 'KTM-BAG-01',
  districtCode: 'KTM',
  address: 'Bagbazar, Kathmandu',
  location: { type: 'Point', coordinates: [85.3206, 27.7054] },
  hasJurisdiction: true,
  status: 'active',
  createdAt: '2026-12-29T10:15:00.000Z',
};

export function stationsRoutes(): RouteSpec[] {
  return [
    {
      method: 'post',
      path: '/stations',
      operationId: 'createStation',
      summary: 'Create a police station',
      description:
        'Government Admin or Police Admin. The optional `jurisdiction` polygon routes incoming cases to this station; without it the nearest active station is used. Audited.',
      tags: ['Stations'],
      access: { type: 'permission', permission: 'station:manage' },
      request: {
        body: createStationBodySchema,
        bodyExamples: {
          withPolygon: {
            summary: 'Station with a jurisdiction polygon',
            value: {
              name: 'Bagbazar Police Station',
              code: 'KTM-BAG-01',
              districtCode: 'KTM',
              location: { longitude: 85.3206, latitude: 27.7054 },
              jurisdiction: {
                type: 'Polygon',
                coordinates: [
                  [
                    [85.31, 27.69],
                    [85.33, 27.69],
                    [85.33, 27.72],
                    [85.31, 27.72],
                    [85.31, 27.69],
                  ],
                ],
              },
            },
          },
        },
      },
      responses: {
        201: { description: 'Created', schema: stationSchema, example: okBody(example) },
        409: { description: '`DUPLICATE_RESOURCE`: code already used' },
      },
      handler: c.create,
    },
    {
      method: 'get',
      path: '/stations',
      operationId: 'listStations',
      summary: 'List police stations',
      tags: ['Stations'],
      access: { type: 'permission', permission: 'station:read' },
      request: { query: listStationsQuerySchema },
      responses: {
        200: {
          description: 'A page of stations',
          schema: stationSchema,
          paged: true,
          example: okBody([example], {
            limit: 20,
            count: 1,
            hasMore: false,
            nextCursor: null,
            sortBy: 'name',
            order: 'asc',
          }),
        },
      },
      handler: c.list,
    },
    {
      method: 'get',
      path: '/stations/:id',
      operationId: 'getStation',
      summary: 'Get one station (with its jurisdiction polygon)',
      tags: ['Stations'],
      access: { type: 'permission', permission: 'station:read' },
      request: { params: idParamsSchema },
      responses: {
        200: { description: 'The station', schema: stationSchema, example: okBody(example) },
        404: { description: '`STATION_NOT_FOUND`' },
      },
      handler: c.get,
    },
    {
      method: 'patch',
      path: '/stations/:id',
      operationId: 'updateStation',
      summary: 'Update a station',
      description:
        'A Police Admin may update only their own stations. Deactivating a station with open cases is refused (`STATION_HAS_OPEN_CASES`). Audited.',
      tags: ['Stations'],
      access: { type: 'permission', permission: 'station:manage' },
      request: {
        params: idParamsSchema,
        body: updateStationBodySchema,
        bodyExamples: { phone: { summary: 'Change phone', value: { phone: '01-4220000' } } },
      },
      responses: {
        200: { description: 'Updated', schema: stationSchema, example: okBody(example) },
        404: { description: '`STATION_NOT_FOUND`' },
        409: { description: '`STATION_HAS_OPEN_CASES`' },
      },
      handler: c.update,
    },
  ];
}
