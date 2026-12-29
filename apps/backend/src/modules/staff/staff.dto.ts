import { z } from 'zod';
import { isoDate, objectId } from '../../openapi/schemas.js';
import { STAFF_ROLES } from '../users/user.constants.js';

export const staffSchema = z
  .object({
    id: objectId,
    role: z.enum(STAFF_ROLES as [string, ...string[]]),
    displayName: z.string(),
    email: z.string(),
    status: z.enum(['active', 'disabled', 'suspended']),
    mustChangePassword: z.boolean(),
    lastLoginAt: isoDate.optional(),
    createdAt: isoDate,
    authority: z
      .object({
        authorityName: z.string(),
        level: z.string(),
        designation: z.string(),
        employeeId: z.string().optional(),
        districtCodes: z.array(z.string()),
      })
      .optional(),
    police: z
      .object({
        stationIds: z.array(objectId),
        badgeNumber: z.string(),
        rank: z.string().optional(),
        dutyStatus: z.string(),
      })
      .optional(),
  })
  .meta({ id: 'Staff' });

export const provisionedStaffSchema = z
  .object({
    staff: staffSchema,
    temporaryPassword: z.string().meta({
      description:
        'Shown ONCE. Hand it to the new user securely; they must change it at first sign-in.',
      example: 'Xk7mQ2pRvN9sTwBd',
    }),
  })
  .meta({ id: 'ProvisionedStaff' });
