import { z } from 'zod';
import { isoDate, objectId } from '../../openapi/schemas.js';
import { DISASTER_CATEGORIES } from '../reports/disasterReport.model.js';
import { AREA_SEVERITIES } from './affectedArea.model.js';

/** Public view of an approved danger zone. Contains no staff identities. */
export const publicZoneSchema = z
  .object({
    id: objectId,
    lineage: objectId,
    version: z.number().int(),
    title: z.string().meta({ example: 'Bagmati river flood zone' }),
    description: z.string().optional(),
    hazardType: z.enum(DISASTER_CATEGORIES),
    severity: z.enum(AREA_SEVERITIES),
    geometry: z
      .object({ type: z.enum(['Polygon', 'MultiPolygon']), coordinates: z.array(z.unknown()) })
      .meta({
        description: 'GeoJSON polygon drawn by an official and approved by a second official',
      }),
    areaKm2: z.number(),
    validFrom: isoDate,
    validUntil: isoDate,
    approvedAt: isoDate,
  })
  .meta({ id: 'PublicZone' });
