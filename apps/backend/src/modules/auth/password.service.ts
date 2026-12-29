import { createHash, randomInt } from 'node:crypto';
import bcrypt from 'bcrypt';

/**
 * Password hashing and policy.
 *
 * bcrypt only looks at the first 72 BYTES of its input, silently ignoring the rest, and
 * mishandles NUL bytes. To avoid both, the password is first reduced with SHA-256 and the
 * 44-character base64 digest (always < 72 bytes, no NULs) is what bcrypt hashes. Every
 * password therefore contributes fully to the hash, whatever its length or characters.
 */

const preHash = (password: string): string =>
  createHash('sha256').update(password, 'utf8').digest('base64');

export interface PasswordService {
  hash(password: string): Promise<string>;
  verify(password: string, hash: string): Promise<boolean>;
  /**
   * Burns the same CPU time as a real verification. Used when the account does not exist so
   * response time does not reveal which identifiers are registered.
   */
  burn(password: string): Promise<void>;
}

export function createPasswordService(cost: number): PasswordService {
  // Computed once, lazily: a valid hash at the configured cost to compare against.
  let decoyHash: Promise<string> | undefined;
  const decoy = () => (decoyHash ??= bcrypt.hash(preHash('decoy-password-never-matches'), cost));

  return {
    hash: (password) => bcrypt.hash(preHash(password), cost),
    verify: (password, hash) => bcrypt.compare(preHash(password), hash),
    burn: async (password) => {
      await bcrypt.compare(preHash(password), await decoy());
    },
  };
}

// --- Policy -----------------------------------------------------------------------------

export const PASSWORD_MAX_LENGTH = 128;
export const CITIZEN_PASSWORD_MIN_LENGTH = 8;
export const STAFF_PASSWORD_MIN_LENGTH = 12;

/** A tiny denylist of the passwords attackers try first. Not a substitute for a breach list. */
const COMMON_PASSWORDS = new Set([
  'password',
  'password1',
  'password123',
  '12345678',
  '123456789',
  '1234567890',
  'qwertyuiop',
  'qwerty123',
  'iloveyou',
  'admin123',
  'welcome1',
  'letmein123',
  'safealert',
  'nepal12345',
  'kathmandu',
  '98765432',
  '11111111',
  '00000000',
]);

export function isCommonPassword(password: string): boolean {
  return COMMON_PASSWORDS.has(password.toLowerCase());
}

export function passwordPolicyError(password: string, minLength: number): string | null {
  if (password.length < minLength) return `Password must be at least ${minLength} characters`;
  if (password.length > PASSWORD_MAX_LENGTH)
    return `Password must be at most ${PASSWORD_MAX_LENGTH} characters`;
  if (isCommonPassword(password)) return 'Password is too common';
  if (/^(.)\1+$/.test(password)) return 'Password must not be a single repeated character';
  return null;
}

/** One-time password for staff accounts: 16 characters, no look-alike characters. */
export function generateTemporaryPassword(): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  return Array.from({ length: 16 }, () => alphabet[randomInt(alphabet.length)]).join('');
}
