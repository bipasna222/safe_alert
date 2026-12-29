import { z } from 'zod';
import { LIMITS } from '@/config/limits';

/**
 * Client-side validation mirrors the backend rules so people get instant feedback; the server
 * stays the authority and its errors are still shown if they differ. Messages are translation
 * keys (`errors.*`), resolved by the form.
 */

export type FieldErrors<K extends string = string> = Partial<Record<K, string>>;

/** Mirrors apps/backend/src/utils/phone.ts: bare Nepali mobiles get +977; everything else needs a country code. */
export function normalizePhone(raw: string): string {
  const compact = raw.replace(/[\s\-().]/g, '');
  if (/^9[678]\d{8}$/.test(compact)) return `+977${compact}`;
  if (compact.startsWith('00')) return `+${compact.slice(2)}`;
  return compact;
}

export const isValidPhone = (raw: string): boolean => /^\+[1-9]\d{7,14}$/.test(normalizePhone(raw));

const phone = z.string().trim().refine(isValidPhone, 'errors.phoneInvalid');
const email = z.string().trim().toLowerCase().pipe(z.email('errors.emailInvalid'));
const password = z
  .string()
  .min(LIMITS.passwordMin, 'errors.passwordShort')
  .max(LIMITS.passwordMax, 'errors.passwordLong');
const displayName = z
  .string()
  .trim()
  .min(LIMITS.displayNameMin, 'errors.nameShort')
  .max(LIMITS.displayNameMax, 'errors.nameLong');

export const registerSchema = z
  .object({
    displayName,
    phone,
    email: z.union([z.literal(''), email]),
    password,
    confirmPassword: z.string(),
  })
  .refine((v) => v.password === v.confirmPassword, { path: ['confirmPassword'], message: 'errors.passwordMismatch' });

export const loginSchema = z.object({
  identifier: z.string().trim().min(3, 'errors.identifierRequired'),
  password: z.string().min(1, 'errors.passwordRequired'),
});

export const forgotSchema = z.object({ identifier: z.string().trim().min(3, 'errors.identifierRequired') });

export const resetSchema = z
  .object({
    identifier: z.string().trim().min(3, 'errors.identifierRequired'),
    code: z.string().trim().regex(/^\d{6}$/, 'errors.codeInvalid'),
    newPassword: password,
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, { path: ['confirmPassword'], message: 'errors.passwordMismatch' });

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'errors.passwordRequired'),
    newPassword: password,
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, { path: ['confirmPassword'], message: 'errors.passwordMismatch' });

export const profileSchema = z.object({ displayName });

export const respondSchema = z.object({
  message: z.string().trim().min(LIMITS.respondMin, 'errors.messageShort').max(LIMITS.respondMax, 'errors.messageLong'),
});

export const descriptionSchema = (kind: 'disaster' | 'police') =>
  z
    .string()
    .trim()
    .min(LIMITS.descriptionMin[kind], 'errors.descriptionShort')
    .max(LIMITS.descriptionMax, 'errors.descriptionLong');

/** Flattens a zod failure into `{ field: messageKey }` (first message per field). */
export function fieldErrors<K extends string>(error: z.ZodError): FieldErrors<K> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? '_');
    if (!(key in out)) out[key] = issue.message;
  }
  return out as FieldErrors<K>;
}

export function validate<T extends z.ZodType>(
  schema: T,
  value: unknown,
): { ok: true; data: z.output<T> } | { ok: false; errors: FieldErrors } {
  const result = schema.safeParse(value);
  return result.success ? { ok: true, data: result.data } : { ok: false, errors: fieldErrors(result.error) };
}
