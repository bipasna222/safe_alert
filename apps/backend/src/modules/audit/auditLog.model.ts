import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import { appendOnlyPlugin, jsonTransformPlugin } from '../common/plugins.js';
import { USER_ROLES, type UserRole } from '../users/user.constants.js';

/**
 * Audit log (SRS §6 / SD-4): who did what to which record, when and from where.
 *
 * Append-only at the application layer (see appendOnlyPlugin). Entries contain NO personal
 * data beyond ids: `summary` is a short human sentence ("approved area <id>") and must never
 * carry phone numbers, e-mail addresses, locations or free text copied from a report.
 *
 * Not implemented yet: hash chaining of entries and a DB user with insert-only rights. Both
 * are needed before launch (see unfinished work in the chunk report).
 */

export const AUDIT_OUTCOMES = ['success', 'failure', 'denied'] as const;

export interface IAuditLog {
  /** Absent for system actors (workers, CLI bootstrap). */
  actor?: Types.ObjectId;
  actorRole?: UserRole;
  /** `domain.verb`, e.g. `zone.approve`, `staff.create`, `report.reveal_reporter`. */
  action: string;
  targetType?: string;
  targetId?: Types.ObjectId;
  summary?: string;
  outcome: (typeof AUDIT_OUTCOMES)[number];
  ip?: string;
  userAgent?: string;
  requestId?: string;
  createdAt: Date;
}

export type AuditLogDocument = HydratedDocument<IAuditLog>;

const auditLogSchema = new Schema<IAuditLog>(
  {
    actor: { type: Schema.Types.ObjectId, ref: 'User' },
    actorRole: { type: String, enum: USER_ROLES },
    action: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
      match: [/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/, 'action must look like "domain.verb"'],
    },
    targetType: { type: String, trim: true, maxlength: 50 },
    targetId: { type: Schema.Types.ObjectId },
    summary: { type: String, trim: true, maxlength: 500 },
    outcome: { type: String, enum: AUDIT_OUTCOMES, default: 'success' },
    ip: { type: String, trim: true, maxlength: 64 },
    userAgent: { type: String, trim: true, maxlength: 300 },
    requestId: { type: String, trim: true, maxlength: 64 },
  },
  // Only createdAt: an audit entry has no "updated" state.
  { timestamps: { createdAt: true, updatedAt: false } },
);

auditLogSchema.index({ createdAt: -1 });
auditLogSchema.index({ actor: 1, createdAt: -1 });
auditLogSchema.index({ targetType: 1, targetId: 1, createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });

auditLogSchema.pre('validate', function () {
  if (this.actor && !this.actorRole)
    this.invalidate('actorRole', 'actorRole is required when actor is set');
  if (this.targetId && !this.targetType)
    this.invalidate('targetType', 'targetType is required when targetId is set');
});

appendOnlyPlugin(auditLogSchema, 'Audit log');
jsonTransformPlugin(auditLogSchema);

export const AuditLogModel = model<IAuditLog>('AuditLog', auditLogSchema);
