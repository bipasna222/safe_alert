import type { AppContext } from '../../context.js';
import { ConflictError } from '../../errors/AppError.js';
import { recordAudit } from '../audit/audit.service.js';
import {
  GovernmentAuthorityModel,
  type AuthorityLevel,
} from '../government/governmentAuthority.model.js';
import { UserModel } from '../users/user.model.js';
import { generateTemporaryPassword } from './password.service.js';

export interface RootAdminInput {
  email: string;
  displayName: string;
  authorityName: string;
  designation: string;
  level?: AuthorityLevel;
  /** Allow creating another root admin when one already exists (recovery). */
  force?: boolean;
}

/**
 * Creates the FIRST government administrator. Reachable only from the operator CLI
 * (`npm run admin:create-root`), never over HTTP: someone with shell access to the server and
 * its database credentials is the only trust anchor. Everybody else is provisioned by an
 * existing administrator through `POST /staff`.
 *
 * The password is generated here and shown once; the account must change it at first login.
 */
export async function createRootAdmin(
  ctx: AppContext,
  input: RootAdminInput,
): Promise<{ id: string; temporaryPassword: string }> {
  const existing = await UserModel.countDocuments({ role: 'government_admin' });
  if (existing > 0 && !input.force) {
    throw new ConflictError(
      'A government administrator already exists. Use --force only for recovery.',
      'ROOT_ADMIN_EXISTS',
    );
  }

  const temporaryPassword = generateTemporaryPassword();
  const user = await UserModel.create({
    role: 'government_admin',
    email: input.email.trim().toLowerCase(),
    displayName: input.displayName,
    passwordHash: await ctx.passwords.hash(temporaryPassword),
    mustChangePassword: true,
    passwordChangedAt: ctx.now(),
  });
  try {
    await GovernmentAuthorityModel.create({
      user: user._id,
      authorityName: input.authorityName,
      level: input.level ?? 'federal',
      designation: input.designation,
    });
  } catch (error) {
    await UserModel.deleteOne({ _id: user._id });
    throw error;
  }
  await recordAudit({
    action: 'staff.create_root',
    target: { type: 'User', id: user._id },
    summary: input.force
      ? 'Root government admin created from the CLI (forced)'
      : 'Root government admin created from the CLI',
  });
  return { id: String(user._id), temporaryPassword };
}
