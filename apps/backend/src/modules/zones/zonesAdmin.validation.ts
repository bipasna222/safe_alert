import { z } from 'zod';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { objectIdString, polygonalGeometryInputSchema } from '../../utils/validation.js';
import { DISASTER_CATEGORIES } from '../reports/disasterReport.model.js';
import { AREA_SEVERITIES, AREA_STATUSES } from './affectedArea.model.js';

const geometry = polygonalGeometryInputSchema.meta({
  description:
    'GeoJSON Polygon or MultiPolygon, [longitude, latitude]. DRAWN BY AN OFFICIAL — never derived from report points. Closed rings, no self-intersection, inside Nepal, ≤ 2000 vertices.',
});

const fields = {
  title: z.string().trim().min(3).max(150).meta({ example: 'Bagmati river flood zone' }),
  description: z.string().trim().max(2000).optional(),
  hazardType: z.enum(DISASTER_CATEGORIES),
  severity: z.enum(AREA_SEVERITIES),
  geometry,
  evidenceReportIds: z
    .array(objectIdString)
    .max(100)
    .optional()
    .meta({
      description: 'Reports shown to the approver as context. They never influence the geometry.',
    }),
};

export const createZoneBodySchema = z.object(fields).strict();
export const updateZoneBodySchema = z
  .object({
    title: fields.title.optional(),
    description: fields.description,
    hazardType: fields.hazardType.optional(),
    severity: fields.severity.optional(),
    geometry: geometry.optional(),
    evidenceReportIds: fields.evidenceReportIds,
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'at least one field is required');

export const submitZoneBodySchema = z
  .object({
    validFrom: z.coerce.date().optional().meta({ description: 'Defaults to now' }),
    validUntil: z.coerce
      .date()
      .meta({
        description: 'Mandatory: every danger zone expires',
        example: '2026-12-31T06:00:00.000Z',
      }),
  })
  .strict();
export const approveZoneBodySchema = z
  .object({ note: z.string().trim().min(2).max(500).optional() })
  .strict();
export const returnZoneBodySchema = z
  .object({
    comment: z
      .string()
      .trim()
      .min(5)
      .max(1000)
      .meta({ example: 'The boundary cuts through the river; extend 500 m east.' }),
  })
  .strict();
export const liftZoneBodySchema = z
  .object({
    reason: z.string().trim().min(5).max(500).meta({ example: 'Water levels have receded.' }),
  })
  .strict();
export const emptyZoneBodySchema = z.object({}).strict();

export const ZONE_SORT_FIELDS = ['updatedAt', 'createdAt', 'title'] as const;
export const listZonesQuerySchema = paginationQuerySchema(ZONE_SORT_FIELDS, {
  sortBy: 'updatedAt',
  order: 'desc',
})
  .extend({
    status: z
      .enum([...AREA_STATUSES, 'active'] as [string, ...string[]])
      .optional()
      .meta({ description: '`active` = approved and currently valid' }),
    hazardType: z.enum(DISASTER_CATEGORIES).optional(),
    severity: z.enum(AREA_SEVERITIES).optional(),
    includeGeometry: z
      .enum(['true', 'false'])
      .default('false')
      .meta({ description: 'Polygons are large; request them only for map views' }),
  })
  .strict();
