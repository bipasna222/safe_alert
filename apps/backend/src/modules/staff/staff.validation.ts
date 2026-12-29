import { z } from 'zod';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { emailSchema, languageSchema, objectIdString } from '../../utils/validation.js';
import { AUTHORITY_LEVELS } from '../government/governmentAuthority.model.js';
import {
  GOVERNMENT_ROLES,
  POLICE_ROLES,
  STAFF_ROLES,
  type UserRole,
} from '../users/user.constants.js';

const authoritySchema = z
  .object({
    authorityName: z
      .string()
      .trim()
      .min(2)
      .max(150)
      .meta({ example: 'District Administration Office, Kaski' }),
    level: z.enum(AUTHORITY_LEVELS),
    designation: z.string().trim().min(2).max(100).meta({ example: 'Disaster Officer' }),
    employeeId: z.string().trim().min(1).max(40).optional(),
    districtCodes: z.array(z.string().trim().min(1).max(20)).max(80).default([]),
  })
  .strict();

const policeProfileSchema = z
  .object({
    stationIds: z
      .array(objectIdString)
      .min(1)
      .max(20)
      .meta({ description: 'Stations this person works at (first = home station)' }),
    badgeNumber: z.string().trim().min(2).max(30).meta({ example: 'NP-10234' }),
    rank: z.string().trim().max(60).optional().meta({ example: 'Inspector' }),
  })
  .strict();

/**
 * Staff are provisioned by administrators only. The caller picks a role; the SERVER decides
 * whether the caller is allowed to grant it (roles.ts) and generates the first password.
 */
export const createStaffBodySchema = z
  .object({
    role: z.enum(STAFF_ROLES as [UserRole, ...UserRole[]]),
    email: emailSchema,
    displayName: z.string().trim().min(2).max(80),
    language: languageSchema.optional(),
    authority: authoritySchema.optional().meta({ description: 'Required for government roles' }),
    police: policeProfileSchema.optional().meta({ description: 'Required for police roles' }),
  })
  .strict()
  .superRefine((value, ctx) => {
    const isGovernment = GOVERNMENT_ROLES.includes(value.role);
    const isPolice = POLICE_ROLES.includes(value.role);
    if (isGovernment && !value.authority)
      ctx.addIssue({
        code: 'custom',
        path: ['authority'],
        message: 'authority is required for government roles',
      });
    if (isGovernment && value.police)
      ctx.addIssue({
        code: 'custom',
        path: ['police'],
        message: 'police is not allowed for government roles',
      });
    if (isPolice && !value.police)
      ctx.addIssue({
        code: 'custom',
        path: ['police'],
        message: 'police is required for police roles',
      });
    if (isPolice && value.authority)
      ctx.addIssue({
        code: 'custom',
        path: ['authority'],
        message: 'authority is not allowed for police roles',
      });
  });

export const STAFF_SORT_FIELDS = ['createdAt', 'displayName'] as const;
export const listStaffQuerySchema = paginationQuerySchema(STAFF_SORT_FIELDS, {
  sortBy: 'createdAt',
  order: 'desc',
})
  .extend({
    role: z.enum(STAFF_ROLES as [UserRole, ...UserRole[]]).optional(),
    status: z.enum(['active', 'disabled']).optional(),
  })
  .strict();

export const staffStatusBodySchema = z
  .object({
    status: z.enum(['active', 'disabled']),
    reason: z.string().trim().min(5).max(300).meta({ example: 'Left the department' }),
  })
  .strict();

export const emptyBodySchema = z.object({}).strict();
