import { z } from 'zod';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { objectIdString } from '../../utils/validation.js';
import { AUDIT_OUTCOMES } from './auditLog.model.js';

export const AUDIT_SORT_FIELDS = ['createdAt'] as const;

export const listAuditQuerySchema = paginationQuerySchema(AUDIT_SORT_FIELDS, {
  sortBy: 'createdAt',
  order: 'desc',
})
  .extend({
    action: z
      .string()
      .trim()
      .regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)?$/, 'domain or domain.verb')
      .optional()
      .meta({
        description: 'Exact action (`zone.approve`) or a whole domain (`staff`)',
        example: 'staff.create',
      }),
    actorId: objectIdString.optional(),
    targetType: z.string().trim().max(50).optional(),
    targetId: objectIdString.optional(),
    outcome: z.enum(AUDIT_OUTCOMES).optional(),
    from: z.coerce.date().optional().meta({ description: 'Inclusive, ISO date-time' }),
    to: z.coerce.date().optional().meta({ description: 'Exclusive, ISO date-time' }),
  })
  .strict();
