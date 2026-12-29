import { z } from 'zod';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { objectIdString } from '../../utils/validation.js';
import { ALERT_LEVELS, CANCELLATION_TYPES } from './alert.model.js';

const localized = (max: number, description: string) =>
  z
    .object({
      en: z.string().trim().min(2).max(max),
      ne: z.string().trim().min(2).max(max).optional(),
    })
    .strict()
    .meta({
      description: `${description} English is required; Nepali is shown to users whose language is Nepali.`,
    });

const title = localized(120, 'Short headline (lock-screen text: no personal data).');
const body = localized(500, 'What is happening and what to do.');
const instructions = localized(1000, 'Optional longer safety instructions.');
const areaName = localized(
  150,
  'The affected district or region in words, e.g. "Melamchi, Sindhupalchok". Shown to everyone, and the main thing people outside the zone read; defaults to the zone title.',
);
const confirm = z.boolean().optional().meta({
  description: 'Must be `true` for a **critical** alert (the explicit second confirmation).',
});

export const issueAlertBodySchema = z
  .object({
    zoneId: objectIdString.meta({
      description: 'An APPROVED, currently valid hazard zone. Nothing else can be targeted.',
    }),
    level: z.enum(ALERT_LEVELS),
    title,
    body,
    instructions: instructions.optional(),
    areaName: areaName.optional(),
    informDistrictCodes: z
      .array(z.string().trim().min(1).max(20))
      .max(50)
      .default([])
      .meta({
        description:
          'Citizens whose home district is listed, and who are NOT inside the zone, get an informational notice.',
        example: ['KTM', 'LAL'],
      }),
    expiresAt: z.coerce
      .date()
      .optional()
      .meta({ description: 'Defaults to the zone’s validity end; cannot exceed it' }),
    confirm,
  })
  .strict();

export const updateAlertBodySchema = z
  .object({
    level: z.enum(ALERT_LEVELS).optional(),
    title: title.optional(),
    body: body.optional(),
    instructions: instructions.optional(),
    confirm,
  })
  .strict()
  .refine(
    (v) =>
      v.level !== undefined ||
      v.title !== undefined ||
      v.body !== undefined ||
      v.instructions !== undefined,
    'change at least one of level, title, body, instructions',
  );

export const cancelAlertBodySchema = z
  .object({
    type: z.enum(CANCELLATION_TYPES).meta({
      description:
        '`all_clear`: the danger has passed. `correction`: the alert was wrong or sent in error.',
    }),
    reason: z.string().trim().min(5).max(500).meta({
      description: 'Internal; recorded in the audit log',
      example: 'Water levels have receded below the danger mark.',
    }),
    message: localized(
      500,
      'What recipients are told (optional; a clear default is used).',
    ).optional(),
  })
  .strict();

export const listAlertsQuerySchema = paginationQuerySchema(['issuedAt'] as const, {
  sortBy: 'issuedAt',
  order: 'desc',
})
  .extend({
    status: z.enum(['active', 'cancelled', 'expired']).optional(),
    level: z.enum(ALERT_LEVELS).optional(),
    zoneId: objectIdString.optional(),
  })
  .strict();
