import type { Types } from 'mongoose';
import { AuditLogModel, type AuditLogDocument, type IAuditLog } from './auditLog.model.js';

/**
 * Single entry point for writing audit entries, so every caller records the same shape.
 * Callers performing a sensitive action should `await` this *before* reporting success: if
 * the audit write fails, the action must fail too (no un-audited privileged actions).
 */

export interface AuditEntryInput {
  action: string;
  actor?: { id: Types.ObjectId | string; role: NonNullable<IAuditLog['actorRole']> };
  target?: { type: string; id: Types.ObjectId | string };
  summary?: string;
  outcome?: IAuditLog['outcome'];
  request?: { ip?: string; userAgent?: string; requestId?: string };
}

export async function recordAudit(entry: AuditEntryInput): Promise<AuditLogDocument> {
  return AuditLogModel.create({
    action: entry.action,
    ...(entry.actor ? { actor: entry.actor.id, actorRole: entry.actor.role } : {}),
    ...(entry.target ? { targetType: entry.target.type, targetId: entry.target.id } : {}),
    ...(entry.summary ? { summary: entry.summary } : {}),
    outcome: entry.outcome ?? 'success',
    ...(entry.request?.ip ? { ip: entry.request.ip } : {}),
    ...(entry.request?.userAgent ? { userAgent: entry.request.userAgent } : {}),
    ...(entry.request?.requestId ? { requestId: entry.request.requestId } : {}),
  });
}

/** Request metadata for audit entries, trimmed to what the schema accepts. */
export function auditRequest(meta: {
  ip?: string | undefined;
  userAgent?: string | undefined;
  requestId?: string | undefined;
}): NonNullable<AuditEntryInput['request']> {
  return {
    ...(meta.ip ? { ip: meta.ip } : {}),
    ...(meta.userAgent ? { userAgent: meta.userAgent.slice(0, 300) } : {}),
    ...(meta.requestId ? { requestId: meta.requestId } : {}),
  };
}
