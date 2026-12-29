import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import { UserModel } from '../users/user.model.js';
import { jsonTransformPlugin } from '../common/plugins.js';

/**
 * Government authority profile: one per government staff user (Government Admin or Verifier).
 *
 * The `User` document answers "who can log in and with which role"; this profile answers "on
 * behalf of which authority, where, and with what designation". Keeping them apart means the
 * identity collection stays small and uniform for all roles, and org-specific fields can grow
 * without touching it. A separate `Organisation` entity can be extracted later if several
 * users must share one authority record.
 */

export const AUTHORITY_LEVELS = ['federal', 'provincial', 'district', 'municipal'] as const;
export type AuthorityLevel = (typeof AUTHORITY_LEVELS)[number];

export interface IGovernmentAuthority {
  user: Types.ObjectId;
  /** e.g. "District Administration Office, Kaski". */
  authorityName: string;
  level: AuthorityLevel;
  designation: string;
  /** Government staff id; unique when present. */
  employeeId?: string;
  /** Districts this official covers. Empty = national scope. */
  districtCodes: string[];
  createdAt: Date;
  updatedAt: Date;
}

export type GovernmentAuthorityDocument = HydratedDocument<IGovernmentAuthority>;

const governmentAuthoritySchema = new Schema<IGovernmentAuthority>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    authorityName: { type: String, required: true, trim: true, minlength: 2, maxlength: 150 },
    level: { type: String, enum: AUTHORITY_LEVELS, required: true },
    designation: { type: String, required: true, trim: true, maxlength: 100 },
    employeeId: { type: String, trim: true, uppercase: true, maxlength: 40 },
    districtCodes: { type: [{ type: String, trim: true, maxlength: 20 }], default: [] },
  },
  { timestamps: true },
);

governmentAuthoritySchema.index({ user: 1 }, { unique: true }); // exactly one profile per user
governmentAuthoritySchema.index(
  { employeeId: 1 },
  { unique: true, partialFilterExpression: { employeeId: { $type: 'string' } } },
);
governmentAuthoritySchema.index({ districtCodes: 1 });

// The linked account must be a government user: a citizen or police account can never carry
// a government authority profile, whichever code path creates it.
governmentAuthoritySchema.pre('validate', async function () {
  if (!this.isNew && !this.isModified('user')) return;
  const user = await UserModel.findById(this.user).select('orgType').lean();
  if (!user) this.invalidate('user', 'user does not exist');
  else if (user.orgType !== 'government')
    this.invalidate('user', 'user must belong to the government organisation');
});

jsonTransformPlugin(governmentAuthoritySchema);

export const GovernmentAuthorityModel = model<IGovernmentAuthority>(
  'GovernmentAuthority',
  governmentAuthoritySchema,
);
