import { z } from 'zod';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { objectIdString } from '../../utils/validation.js';
import { DISASTER_CATEGORIES, DISASTER_REPORT_STATUSES } from '../reports/disasterReport.model.js';

export const GOV_REPORT_SORT_FIELDS = ['createdAt', 'updatedAt'] as const;

/** Oldest first by default: a verification queue should be worked in arrival order. */
export const listGovReportsQuerySchema = paginationQuerySchema(GOV_REPORT_SORT_FIELDS, {
  sortBy: 'createdAt',
  order: 'asc',
})
  .extend({
    status: z.enum(DISASTER_REPORT_STATUSES).optional(),
    category: z.enum(DISASTER_CATEGORIES).optional(),
    from: z.coerce.date().optional().meta({ description: 'Created at or after (ISO date-time)' }),
    to: z.coerce.date().optional().meta({ description: 'Created before (ISO date-time)' }),
  })
  .strict();

export const verifyBodySchema = z
  .object({
    note: z
      .string()
      .trim()
      .min(2)
      .max(1000)
      .optional()
      .meta({ description: 'Internal note, never shown to the reporter' }),
  })
  .strict();
export const rejectBodySchema = z
  .object({
    reason: z.string().trim().min(5).max(500).meta({
      description: 'Shown to the reporter',
      example: 'The photo shows a different location.',
    }),
  })
  .strict();
export const requestInfoBodySchema = z
  .object({
    message: z.string().trim().min(5).max(500).meta({
      description: 'Shown to the reporter',
      example: 'Please confirm the name of the nearest school.',
    }),
  })
  .strict();
export const duplicateBodySchema = z
  .object({
    duplicateOf: objectIdString.meta({ description: 'The report this one repeats' }),
    note: z.string().trim().min(2).max(1000).optional(),
  })
  .strict();
export const revealBodySchema = z
  .object({
    reason: z.string().trim().min(10).max(300).meta({
      description: 'Why you need the reporter’s contact details (audited)',
      example: 'Need to call the reporter to confirm the exact bridge location.',
    }),
  })
  .strict();
export const startReviewBodySchema = z.object({}).strict();

export const resolveReportBodySchema = z
  .object({
    note: z
      .string()
      .trim()
      .min(2)
      .max(1000)
      .optional()
      .meta({ description: 'Internal note, never shown to the reporter' }),
  })
  .strict();
