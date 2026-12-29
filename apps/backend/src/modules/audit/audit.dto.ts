import { z } from 'zod';
import { isoDate, objectId } from '../../openapi/schemas.js';
import { USER_ROLES } from '../users/user.constants.js';
import { AUDIT_OUTCOMES, type IAuditLog } from './auditLog.model.js';
import type { Types } from 'mongoose';

export const auditEntrySchema = z
  .object({
    id: objectId,
    action: z.string().meta({ example: 'staff.create' }),
    actor: z
      .object({ id: objectId, role: z.enum(USER_ROLES) })
      .optional()
      .meta({ description: 'Absent for system actions (CLI, workers)' }),
    target: z.object({ type: z.string(), id: objectId }).optional(),
    summary: z.string().optional(),
    outcome: z.enum(AUDIT_OUTCOMES),
    ip: z.string().optional(),
    requestId: z.string().optional(),
    createdAt: isoDate,
  })
  .meta({ id: 'AuditEntry' });

export function toAuditDto(
  entry: IAuditLog & { _id: Types.ObjectId },
): z.output<typeof auditEntrySchema> {
  return {
    id: String(entry._id),
    action: entry.action,
    ...(entry.actor && entry.actorRole
      ? { actor: { id: String(entry.actor), role: entry.actorRole } }
      : {}),
    ...(entry.targetType && entry.targetId
      ? { target: { type: entry.targetType, id: String(entry.targetId) } }
      : {}),
    ...(entry.summary ? { summary: entry.summary } : {}),
    outcome: entry.outcome,
    ...(entry.ip ? { ip: entry.ip } : {}),
    ...(entry.requestId ? { requestId: entry.requestId } : {}),
    createdAt: entry.createdAt.toISOString(),
  };
}
