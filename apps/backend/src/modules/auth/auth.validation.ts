import { z } from 'zod';
import {
  emailSchema,
  homeAreaSchema,
  languageSchema,
  passwordSchema,
  phoneSchema,
} from '../../utils/validation.js';

/**
 * Request schemas for authentication. All are `.strict()`: an unexpected key (for example
 * `role` on registration) is a 400 error, not silently ignored, so attempts to inject
 * privileges are loud.
 */

export const registerBodySchema = z
  .object({
    phone: phoneSchema,
    password: passwordSchema,
    displayName: z.string().trim().min(2).max(80).meta({ example: 'Sita Gurung' }),
    email: emailSchema.optional(),
    language: languageSchema.optional(),
    homeArea: homeAreaSchema.optional(),
  })
  .strict();

const identifierSchema = z
  .string()
  .trim()
  .min(3)
  .max(254)
  .meta({ description: 'Phone number or e-mail address', example: '9841234567' });

export const loginBodySchema = z
  .object({ identifier: identifierSchema, password: z.string().min(1).max(128) })
  .strict();

export const staffLoginBodySchema = z
  .object({
    email: emailSchema,
    password: z.string().min(1).max(128),
    refreshTransport: z
      .enum(['body', 'cookie'])
      .default('body')
      .meta({
        description:
          '`cookie` (web dashboards): the refresh token is set as an HttpOnly, SameSite=Strict cookie scoped to /api/v1/auth and is NOT returned in the JSON, so page scripts can never read it. `body` (default, mobile): returned in the JSON.',
      }),
  })
  .strict();

export const refreshBodySchema = z
  .object({
    refreshToken: z
      .string()
      .trim()
      .min(20)
      .max(200)
      .optional()
      .meta({ description: 'Omit to use the HttpOnly cookie set at sign-in (then the `X-SafeAlert-Client: dashboard` header is required).' }),
  })
  .strict();

export const logoutBodySchema = z
  .object({
    installationId: z
      .string()
      .trim()
      .min(8)
      .max(100)
      .optional()
      .meta({ description: 'If given, push notifications to this device stop immediately' }),
  })
  .strict();

export const forgotPasswordBodySchema = z.object({ identifier: identifierSchema }).strict();

export const resetPasswordBodySchema = z
  .object({
    identifier: identifierSchema,
    code: z
      .string()
      .regex(/^\d{6}$/, 'must be 6 digits')
      .meta({ example: '482915' }),
    newPassword: passwordSchema,
  })
  .strict();

export const changePasswordBodySchema = z
  .object({
    currentPassword: z.string().min(1).max(128),
    // Length is enforced per role in the service (staff need 12 characters).
    newPassword: z.string().min(8).max(128),
  })
  .strict();
