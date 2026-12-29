import { z } from 'zod';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { objectIdString } from '../../utils/validation.js';
import { ASSIGNMENT_ROLES } from './assignment.model.js';
import {
  CASE_PRIORITIES,
  CASE_STATUSES,
  OUTCOME_CODES,
  POLICE_CASE_CATEGORIES,
} from './policeCase.model.js';

export const CASE_SORT_FIELDS = ['priorityRank', 'createdAt'] as const;

/** Default: most urgent first (critical → low), oldest first within the same urgency. */
export const listCasesQuerySchema = paginationQuerySchema(CASE_SORT_FIELDS, {
  sortBy: 'priorityRank',
  order: 'asc',
})
  .extend({
    status: z.enum(CASE_STATUSES).optional(),
    priority: z.enum(CASE_PRIORITIES).optional(),
    category: z.enum(POLICE_CASE_CATEGORIES).optional(),
    isSos: z.enum(['true', 'false']).optional(),
    open: z
      .enum(['true', 'false'])
      .optional()
      .meta({ description: '`true` hides closed and rejected cases' }),
    stationId: objectIdString.optional().meta({ description: 'Narrow to one of your stations' }),
  })
  .strict();

export const triageBodySchema = z
  .object({
    priority: z.enum(CASE_PRIORITIES).optional(),
    category: z.enum(POLICE_CASE_CATEGORIES).optional(),
    note: z
      .string()
      .trim()
      .min(2)
      .max(1000)
      .optional()
      .meta({ description: 'Internal; recorded in the timeline' }),
  })
  .strict()
  .refine(
    (value) => value.priority !== undefined || value.category !== undefined,
    'priority or category is required',
  );

export const assignBodySchema = z
  .object({
    officerId: objectIdString.meta({
      description: 'The officer’s user id (from `GET /police/officers`)',
    }),
    role: z.enum(ASSIGNMENT_ROLES).default('primary'),
  })
  .strict();

export const reassignBodySchema = z
  .object({
    officerId: objectIdString,
    reason: z.string().trim().min(5).max(300).meta({ example: 'Officer’s vehicle broke down.' }),
  })
  .strict();

export const declineBodySchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(5)
      .max(300)
      .meta({ example: 'Off duty after a double shift; handing back.' }),
  })
  .strict();
export const fieldStatusBodySchema = z
  .object({
    status: z.enum(['en_route', 'on_scene']),
    note: z.string().trim().min(2).max(1000).optional(),
  })
  .strict();
export const resolveBodySchema = z
  .object({
    outcomeCode: z.enum(OUTCOME_CODES),
    note: z.string().trim().min(2).max(1000).optional(),
  })
  .strict();
export const closeBodySchema = z
  .object({ note: z.string().trim().min(2).max(1000).optional() })
  .strict();
export const rejectCaseBodySchema = z
  .object({
    reason: z.string().trim().min(5).max(500).meta({
      description: 'Shown to the reporter',
      example: 'Duplicate of an existing case at this location.',
    }),
  })
  .strict();
export const caseNoteBodySchema = z
  .object({
    text: z
      .string()
      .trim()
      .min(2)
      .max(2000)
      .meta({ example: 'Witness says the vehicle left towards Teku.' }),
    visibility: z.enum(['internal', 'reporter']).default('internal').meta({
      description: '`reporter` shows the text to the citizen; dispatchers and admins only',
    }),
  })
  .strict();
export const revealCaseBodySchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(10)
      .max(300)
      .meta({ example: 'Need to call the reporter for the exact entrance.' }),
  })
  .strict();
export const emptyCaseBodySchema = z.object({}).strict();

export const listMyAssignmentsQuerySchema = paginationQuerySchema(['assignedAt'] as const, {
  sortBy: 'assignedAt',
  order: 'desc',
}).strict();

export const OFFICER_SORT_FIELDS = ['badgeNumber', 'createdAt'] as const;
export const listOfficersQuerySchema = paginationQuerySchema(OFFICER_SORT_FIELDS, {
  sortBy: 'badgeNumber',
  order: 'asc',
})
  .extend({
    stationId: objectIdString.optional(),
    dutyStatus: z.enum(['on_duty', 'off_duty', 'on_leave']).optional(),
    available: z
      .enum(['true', 'false'])
      .optional()
      .meta({ description: '`true` = on duty and without an active primary assignment' }),
  })
  .strict();

export const dutyBodySchema = z
  .object({
    dutyStatus: z.enum(['on_duty', 'off_duty', 'on_leave']),
    location: z
      .object({
        longitude: z.number(),
        latitude: z.number(),
        accuracyMeters: z.number().min(0).max(100_000).optional(),
      })
      .strict()
      .optional()
      .meta({
        description: 'Your current position. Stored only while on duty; going off duty erases it.',
      }),
  })
  .strict();
