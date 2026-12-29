import { randomBytes } from 'node:crypto';
import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import { E164_PATTERN, normalizePhone } from '../../utils/phone.js';
import { jsonTransformPlugin } from '../common/plugins.js';
import {
  LANGUAGES,
  ORG_TYPES,
  ROLE_ORG,
  USER_ROLES,
  USER_STATUSES,
  type Language,
  type OrgType,
  type UserRole,
  type UserStatus,
} from './user.constants.js';

export interface IUser {
  role: UserRole;
  /** Derived from `role` on every validation; never trusted from input. */
  orgType: OrgType;
  /** E.164, unique. Required for citizens. */
  phone?: string;
  /** Lower-cased, unique. Required for staff. */
  email?: string;
  /** bcrypt hash only; the model refuses anything that does not look like one. */
  passwordHash: string;
  displayName: string;
  /** Stable anonymous handle shown to staff instead of the citizen's identity. */
  pseudonym?: string;
  language: Language;
  status: UserStatus;
  statusReason?: string;
  mustChangePassword: boolean;
  mfa: { enabled: boolean; secretEncrypted?: string; recoveryCodeHashes?: string[] };
  failedLoginCount: number;
  lockedUntil?: Date;
  lastLoginAt?: Date;
  passwordChangedAt?: Date;
  phoneVerifiedAt?: Date;
  emailVerifiedAt?: Date;
  /** Who provisioned this account (staff); absent for self-registered citizens. */
  createdBy?: Types.ObjectId;
  homeArea?: { districtCode?: string; municipalityCode?: string };
  createdAt: Date;
  updatedAt: Date;
}

export type UserDocument = HydratedDocument<IUser>;

const BCRYPT_HASH = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const userSchema = new Schema<IUser>(
  {
    role: { type: String, enum: USER_ROLES, required: true },
    orgType: { type: String, enum: ORG_TYPES, required: true },
    phone: {
      type: String,
      trim: true,
      // Setters also run while Mongoose casts query filters, so the value may be any type
      // (e.g. an injected object). Normalise strings only; Mongoose then rejects the rest.
      set: (value: unknown) => (typeof value === 'string' ? normalizePhone(value) : value),
      match: [
        E164_PATTERN,
        'phone must be a valid international number (E.164), e.g. +9779841234567',
      ],
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      maxlength: 254,
      match: [EMAIL, 'email is not valid'],
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
      validate: {
        validator: (value: string) => BCRYPT_HASH.test(value),
        message: 'passwordHash must be a bcrypt hash (plain-text passwords are never stored)',
      },
    },
    displayName: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    pseudonym: { type: String, trim: true, maxlength: 40 },
    language: { type: String, enum: LANGUAGES, default: 'ne' },
    status: { type: String, enum: USER_STATUSES, default: 'active' },
    statusReason: { type: String, trim: true, maxlength: 300 },
    mustChangePassword: { type: Boolean, default: false },
    mfa: {
      enabled: { type: Boolean, default: false },
      secretEncrypted: { type: String, select: false },
      recoveryCodeHashes: { type: [String], select: false, default: undefined },
    },
    failedLoginCount: { type: Number, default: 0, min: 0 },
    lockedUntil: Date,
    lastLoginAt: Date,
    passwordChangedAt: Date,
    phoneVerifiedAt: Date,
    emailVerifiedAt: Date,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    homeArea: {
      districtCode: { type: String, trim: true, maxlength: 20 },
      municipalityCode: { type: String, trim: true, maxlength: 20 },
    },
  },
  { timestamps: true },
);

// Uniqueness. Partial indexes (not `sparse`) so that a missing OR null value never collides;
// only real strings take part in the uniqueness check.
userSchema.index(
  { phone: 1 },
  { unique: true, partialFilterExpression: { phone: { $type: 'string' } } },
);
userSchema.index(
  { email: 1 },
  { unique: true, partialFilterExpression: { email: { $type: 'string' } } },
);
userSchema.index(
  { pseudonym: 1 },
  { unique: true, partialFilterExpression: { pseudonym: { $type: 'string' } } },
);
userSchema.index({ orgType: 1, role: 1, status: 1, createdAt: -1 });

userSchema.pre('validate', function () {
  // Server-assigned organisation: any client-supplied value is overwritten.
  this.orgType = ROLE_ORG[this.role];

  if (this.role === 'citizen') {
    if (!this.phone) this.invalidate('phone', 'phone is required for citizens');
    if (!this.pseudonym) this.pseudonym = `Citizen-${randomBytes(5).toString('hex').toUpperCase()}`;
    if (this.createdBy)
      this.invalidate('createdBy', 'citizens register themselves; createdBy must be empty');
  } else {
    if (!this.email) this.invalidate('email', 'email is required for staff accounts');
    if (this.pseudonym) this.invalidate('pseudonym', 'only citizens have a pseudonym');
  }
});

userSchema.pre('validate', function () {
  if (this.status === 'active') this.statusReason = undefined;
});

jsonTransformPlugin(userSchema);

export const UserModel = model<IUser>('User', userSchema);
