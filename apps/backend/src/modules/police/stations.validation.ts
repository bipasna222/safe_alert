import { z } from 'zod';
import {
  checkPointCoordinates,
  validatePolygonalGeometry,
  type PolygonalGeometry,
} from '../../utils/geo.js';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { STATION_STATUSES } from './policeStation.model.js';

const stationPoint = z
  .object({
    longitude: z.number().meta({ example: 85.324 }),
    latitude: z.number().meta({ example: 27.7172 }),
  })
  .strict()
  .superRefine((value, ctx) => {
    const problem = checkPointCoordinates([value.longitude, value.latitude]);
    if (problem) ctx.addIssue({ code: 'custom', path: ['longitude'], message: problem });
  });

const jurisdictionSchema = z
  .object({ type: z.enum(['Polygon', 'MultiPolygon']), coordinates: z.array(z.unknown()).min(1) })
  .strict()
  .superRefine((value, ctx) => {
    const result = validatePolygonalGeometry(value);
    for (const message of result.errors) ctx.addIssue({ code: 'custom', message });
  })
  // Structure was verified just above, so the loose Zod output can be narrowed safely.
  .transform((value) => value as unknown as PolygonalGeometry)
  .meta({ description: 'GeoJSON Polygon/MultiPolygon used to route cases to this station' });

const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9-]{2,23}$/, '3–24 characters: letters, digits, hyphens')
  .meta({ example: 'KTM-BAG-01' });

export const createStationBodySchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    code,
    districtCode: z.string().trim().min(1).max(20),
    address: z.string().trim().max(250).optional(),
    phone: z.string().trim().max(30).optional(),
    location: stationPoint,
    jurisdiction: jurisdictionSchema.optional(),
  })
  .strict();

export const updateStationBodySchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    address: z.string().trim().max(250).optional(),
    phone: z.string().trim().max(30).optional(),
    location: stationPoint.optional(),
    jurisdiction: jurisdictionSchema.optional(),
    status: z.enum(STATION_STATUSES).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'at least one field is required');

export const STATION_SORT_FIELDS = ['name', 'createdAt'] as const;
export const listStationsQuerySchema = paginationQuerySchema(STATION_SORT_FIELDS, {
  sortBy: 'name',
  order: 'asc',
})
  .extend({
    districtCode: z.string().trim().max(20).optional(),
    status: z.enum(STATION_STATUSES).optional(),
  })
  .strict();
