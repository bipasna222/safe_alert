import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import { jsonTransformPlugin } from '../common/plugins.js';

/**
 * Login session = one refresh-token "family".
 *
 * Why a session document (and not just stateless JWTs): logout, "log out everywhere",
 * password change, account disable and stolen-token detection all need the server to be able
 * to say "this login is over" immediately. Every authenticated request checks that its
 * session is still live (see `authenticate` middleware).
 *
 * Refresh tokens are opaque random strings; only their SHA-256 hash is stored, so a database
 * leak does not yield usable tokens. On each refresh the token is rotated: the old hash moves
 * to `previousTokenHash`. Presenting that old token again means a copy was stolen (or replayed),
 * and the whole session is revoked.
 */

export const SESSION_REVOKE_REASONS = [
  'logout',
  'logout_all',
  'password_change',
  'password_reset',
  'refresh_reuse',
  'account_disabled',
  'admin_reset',
] as const;
export type SessionRevokeReason = (typeof SESSION_REVOKE_REASONS)[number];

export interface ISession {
  user: Types.ObjectId;
  /** SHA-256 (hex) of the current refresh token. */
  currentTokenHash: string;
  /** SHA-256 (hex) of the token that was current before the last rotation. */
  previousTokenHash?: string;
  rotatedAt?: Date;
  expiresAt: Date;
  revokedAt?: Date;
  revokedReason?: SessionRevokeReason;
  userAgent?: string;
  ip?: string;
  lastUsedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type SessionDocument = HydratedDocument<ISession>;

const sessionSchema = new Schema<ISession>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    currentTokenHash: { type: String, required: true, minlength: 64, maxlength: 64 },
    previousTokenHash: { type: String, minlength: 64, maxlength: 64 },
    rotatedAt: Date,
    expiresAt: { type: Date, required: true },
    revokedAt: Date,
    revokedReason: { type: String, enum: SESSION_REVOKE_REASONS },
    userAgent: { type: String, trim: true, maxlength: 300 },
    ip: { type: String, trim: true, maxlength: 64 },
    lastUsedAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

sessionSchema.index({ currentTokenHash: 1 }, { unique: true });
sessionSchema.index(
  { previousTokenHash: 1 },
  { partialFilterExpression: { previousTokenHash: { $type: 'string' } } },
);
sessionSchema.index({ user: 1, revokedAt: 1 }); // "revoke all sessions of user"
// MongoDB removes expired sessions automatically.
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

jsonTransformPlugin(sessionSchema);

export const SessionModel = model<ISession>('Session', sessionSchema);
