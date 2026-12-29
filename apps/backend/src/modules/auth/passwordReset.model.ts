import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import { jsonTransformPlugin } from '../common/plugins.js';

/**
 * One-time password-reset code (6 digits) sent to the account owner.
 *
 * Only an HMAC of the code is stored. A six-digit code is guessable in principle, so the
 * protections are layered: short life (10 min), a hard cap on wrong attempts, only the newest
 * code per user is valid, and per-IP rate limits on the endpoints.
 */

export const MAX_RESET_ATTEMPTS = 5;

export interface IPasswordReset {
  user: Types.ObjectId;
  codeHmac: string;
  attempts: number;
  expiresAt: Date;
  usedAt?: Date;
  createdAt: Date;
}

export type PasswordResetDocument = HydratedDocument<IPasswordReset>;

const passwordResetSchema = new Schema<IPasswordReset>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    codeHmac: { type: String, required: true, select: false, minlength: 64, maxlength: 64 },
    attempts: { type: Number, default: 0, min: 0 },
    expiresAt: { type: Date, required: true },
    usedAt: Date,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

passwordResetSchema.index({ user: 1, createdAt: -1 });
passwordResetSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

jsonTransformPlugin(passwordResetSchema);

export const PasswordResetModel = model<IPasswordReset>('PasswordReset', passwordResetSchema);
