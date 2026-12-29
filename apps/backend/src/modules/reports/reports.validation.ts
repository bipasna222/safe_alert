import { z } from 'zod';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { incidentLocationInputSchema, mediaInputSchema } from '../../utils/validation.js';
import { POLICE_CASE_CATEGORIES } from '../police/policeCase.model.js';
import { CITIZEN_CASE_STATUSES, CITIZEN_DISASTER_STATUSES } from './citizenVocabulary.js';
import { DISASTER_CATEGORIES, SELF_SEVERITIES } from './disasterReport.model.js';

const mediaList = z.array(mediaInputSchema).max(10).default([]).meta({
  description:
    'Files already uploaded to Cloudinary (the app uploads directly; only metadata is sent here)',
});

export const createDisasterReportBodySchema = z
  .object({
    category: z.enum(DISASTER_CATEGORIES),
    description: z
      .string()
      .trim()
      .min(5)
      .max(2000)
      .meta({ example: 'Landslide blocked the road near the school; two houses damaged.' }),
    selfSeverity: z.enum(SELF_SEVERITIES).optional(),
    location: incidentLocationInputSchema.meta({
      description: 'The reported incident POINT. Never treated as an affected area.',
    }),
    media: mediaList,
  })
  .strict();

/** Citizens cannot pick the staff-only `disaster_support` category. */
export const CITIZEN_POLICE_CATEGORIES = POLICE_CASE_CATEGORIES.filter(
  (c) => c !== 'disaster_support',
) as [(typeof POLICE_CASE_CATEGORIES)[number], ...(typeof POLICE_CASE_CATEGORIES)[number][]];

export const createPoliceReportBodySchema = z
  .object({
    category: z.enum(CITIZEN_POLICE_CATEGORIES),
    description: z
      .string()
      .trim()
      .min(3)
      .max(2000)
      .meta({ example: 'My motorbike was stolen outside the Bagbazar market.' }),
    location: incidentLocationInputSchema,
    media: mediaList,
  })
  .strict();

export const sosBodySchema = z
  .object({
    location: incidentLocationInputSchema,
    description: z
      .string()
      .trim()
      .min(3)
      .max(2000)
      .optional()
      .meta({ description: 'Optional; one tap with just a location is enough' }),
    media: mediaList,
  })
  .strict();

export const respondBodySchema = z
  .object({
    message: z
      .string()
      .trim()
      .min(2)
      .max(1000)
      .meta({ example: 'The photos are from this morning, taken from the school gate.' }),
  })
  .strict();

export const MY_REPORT_SORT_FIELDS = ['createdAt'] as const;

export const listMyDisasterReportsQuerySchema = paginationQuerySchema(MY_REPORT_SORT_FIELDS, {
  sortBy: 'createdAt',
  order: 'desc',
})
  .extend({
    status: z.enum(CITIZEN_DISASTER_STATUSES).optional(),
    category: z.enum(DISASTER_CATEGORIES).optional(),
  })
  .strict();

export const listMyPoliceReportsQuerySchema = paginationQuerySchema(MY_REPORT_SORT_FIELDS, {
  sortBy: 'createdAt',
  order: 'desc',
})
  .extend({
    status: z.enum(CITIZEN_CASE_STATUSES).optional(),
    category: z.enum(CITIZEN_POLICE_CATEGORIES).optional(),
  })
  .strict();
