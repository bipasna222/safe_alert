import { z } from 'zod';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { DISASTER_CATEGORIES } from '../reports/disasterReport.model.js';
import { AREA_SEVERITIES } from './affectedArea.model.js';

/** Sortable fields are always present on approved areas and covered by indexes. */
export const ACTIVE_ZONE_SORT_FIELDS = ['approvedAt', 'validUntil', 'areaKm2'] as const;

export const listActiveZonesQuerySchema = paginationQuerySchema(ACTIVE_ZONE_SORT_FIELDS, {
  sortBy: 'approvedAt',
  order: 'desc',
})
  .extend({
    hazardType: z.enum(DISASTER_CATEGORIES).optional(),
    severity: z.enum(AREA_SEVERITIES).optional(),
    /** Optional "zones containing this point" filter (e.g. "am I in a danger zone?"). */
    lng: z.coerce.number().min(-180).max(180).optional(),
    lat: z.coerce.number().min(-90).max(90).optional(),
  })
  .strict()
  .refine((query) => (query.lng === undefined) === (query.lat === undefined), {
    message: 'lng and lat must be provided together',
    path: ['lng'],
  });

export type ListActiveZonesQuery = z.output<typeof listActiveZonesQuerySchema>;
