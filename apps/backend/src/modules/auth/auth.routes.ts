import { z } from 'zod';
import type { RouteLimiters } from '../../middleware/rateLimiter.js';
import type { RouteSpec } from '../../openapi/registry.js';
import { okBody } from '../../openapi/schemas.js';
import type { AuthService } from './auth.service.js';
import { createAuthController, type CookieSettings } from './auth.controller.js';
import { authResultSchema, messageSchema } from './auth.dto.js';
import {
  changePasswordBodySchema,
  forgotPasswordBodySchema,
  loginBodySchema,
  logoutBodySchema,
  refreshBodySchema,
  registerBodySchema,
  resetPasswordBodySchema,
  staffLoginBodySchema,
} from './auth.validation.js';
import { tokenPairSchema } from './auth.dto.js';

const exampleProfile = {
  id: '6772a1f2c4e1b2a3d4e5f601',
  role: 'citizen',
  displayName: 'Sita Gurung',
  phone: '+9779841234567',
  phoneVerified: false,
  pseudonym: 'Citizen-9F3A1C0B27',
  language: 'ne',
  mustChangePassword: false,
  permissions: [
    'report:create',
    'report:read_own',
    'report:cancel_own',
    'location:update_own',
    'notification:read_own',
    'device:register',
  ],
  createdAt: '2026-12-29T10:15:00.000Z',
};
const exampleTokens = {
  accessToken: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.…',
  refreshToken: 'q3v9d2n1xk8Zr5fT0h7Lw4aBcYJmP6uEoS_iGtNHDyA',
  tokenType: 'Bearer',
  expiresIn: 900,
};
const messageExample = (message: string) => okBody({ message });

export function authRoutes(
  auth: AuthService,
  limiters: RouteLimiters,
  cookies: CookieSettings,
): RouteSpec[] {
  const c = createAuthController(auth, cookies);

  return [
    {
      method: 'post',
      path: '/auth/register',
      operationId: 'registerCitizen',
      summary: 'Register a citizen account',
      description:
        'Creates a **citizen** account and signs it in. This is the only public way to create an account and it can only ever create a citizen: the request has no `role` field and unknown fields are rejected. Government and police staff are provisioned by administrators (`POST /staff`).',
      tags: ['Auth'],
      access: { type: 'public' },
      rateLimit: limiters.accountFlow,
      request: {
        body: registerBodySchema,
        bodyExamples: {
          minimal: {
            summary: 'Phone and password',
            value: {
              phone: '9841234567',
              password: 'correct-horse-battery',
              displayName: 'Sita Gurung',
            },
          },
          full: {
            summary: 'With optional fields',
            value: {
              phone: '+9779841234567',
              password: 'correct-horse-battery',
              displayName: 'Sita Gurung',
              email: 'sita@example.np',
              language: 'ne',
              homeArea: { districtCode: 'KTM' },
            },
          },
        },
      },
      responses: {
        201: {
          description: 'Account created and signed in',
          schema: authResultSchema,
          example: okBody({ user: exampleProfile, tokens: exampleTokens }),
        },
        409: { description: '`DUPLICATE_RESOURCE`: the phone or e-mail is already registered' },
      },
      handler: c.register,
    },
    {
      method: 'post',
      path: '/auth/login',
      operationId: 'loginCitizen',
      summary: 'Sign in (citizen)',
      description:
        'Sign in with phone number or e-mail and password. Every failure — unknown account, wrong password, locked or disabled account, or a staff account — returns the same `AUTH_INVALID_CREDENTIALS` error. After 5 wrong passwords the account is locked for 15 minutes.',
      tags: ['Auth'],
      access: { type: 'public' },
      rateLimit: limiters.login,
      request: {
        body: loginBodySchema,
        bodyExamples: {
          phone: {
            summary: 'By phone',
            value: { identifier: '9841234567', password: 'correct-horse-battery' },
          },
        },
      },
      responses: {
        200: {
          description: 'Signed in',
          schema: authResultSchema,
          example: okBody({ user: exampleProfile, tokens: exampleTokens }),
        },
        401: { description: '`AUTH_INVALID_CREDENTIALS`' },
      },
      handler: c.login,
    },
    {
      method: 'post',
      path: '/auth/staff/login',
      operationId: 'loginStaff',
      summary: 'Sign in (government or police staff)',
      description:
        'Staff sign in with e-mail and password. Citizen accounts cannot use this endpoint. If `user.mustChangePassword` is true (first login with a temporary password) every other endpoint answers `PASSWORD_CHANGE_REQUIRED` until `POST /auth/password/change` succeeds. Successes and failures are audited.',
      tags: ['Auth'],
      access: { type: 'public' },
      rateLimit: limiters.login,
      request: {
        body: staffLoginBodySchema,
        bodyExamples: {
          staff: {
            summary: 'Dispatcher',
            value: { email: 'dispatcher@police.example.np', password: 'temporary-password-123' },
          },
        },
      },
      responses: {
        200: {
          description: 'Signed in',
          schema: authResultSchema,
          example: okBody({
            user: {
              ...exampleProfile,
              role: 'dispatcher',
              email: 'dispatcher@police.example.np',
              phone: undefined,
              pseudonym: undefined,
              mustChangePassword: true,
            },
            tokens: exampleTokens,
          }),
        },
        401: { description: '`AUTH_INVALID_CREDENTIALS`' },
      },
      handler: c.staffLogin,
    },
    {
      method: 'post',
      path: '/auth/refresh',
      operationId: 'refreshTokens',
      summary: 'Exchange a refresh token for a new token pair',
      description:
        'Refresh tokens are single-use. The response contains a NEW refresh token that replaces the old one. Presenting an old (already used) refresh token revokes the whole session (`AUTH_SESSION_REVOKED`) because it indicates the token was copied.',
      tags: ['Auth'],
      access: { type: 'public' },
      request: {
        body: refreshBodySchema,
        bodyExamples: {
          refresh: {
            summary: 'Refresh',
            value: { refreshToken: 'q3v9d2n1xk8Zr5fT0h7Lw4aBcYJmP6uEoS_iGtNHDyA' },
          },
        },
      },
      responses: {
        200: {
          description: 'New token pair',
          schema: tokenPairSchema,
          example: okBody(exampleTokens),
        },
        401: { description: '`AUTH_REFRESH_INVALID` or `AUTH_SESSION_REVOKED` — sign in again' },
      },
      handler: c.refresh,
    },
    {
      method: 'post',
      path: '/auth/logout',
      operationId: 'logout',
      summary: 'Sign out this device',
      description:
        'Revokes the current session immediately (the access token stops working at once). Pass `installationId` to also stop push notifications to this device.',
      tags: ['Auth'],
      access: { type: 'authenticated', allowPasswordChangePending: true },
      request: {
        body: logoutBodySchema,
        bodyExamples: {
          withDevice: {
            summary: 'Also unregister the device',
            value: { installationId: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d' },
          },
        },
      },
      responses: {
        200: {
          description: 'Signed out',
          schema: messageSchema,
          example: messageExample('Signed out'),
        },
      },
      handler: c.logout,
    },
    {
      method: 'post',
      path: '/auth/logout-all',
      operationId: 'logoutAll',
      summary: 'Sign out everywhere',
      description:
        'Revokes every session of the account and stops push notifications to all its devices.',
      tags: ['Auth'],
      access: { type: 'authenticated', allowPasswordChangePending: true },
      responses: {
        200: {
          description: 'All sessions revoked',
          schema: messageSchema.extend({ sessionsRevoked: z.number().int() }),
          example: okBody({ message: 'Signed out of all devices', sessionsRevoked: 3 }),
        },
      },
      handler: c.logoutAll,
    },
    {
      method: 'post',
      path: '/auth/password/forgot',
      operationId: 'forgotPassword',
      summary: 'Start a password reset (citizens)',
      description:
        'Sends a 6-digit code to the account’s phone or e-mail. The response is always `202` with the same text, whether or not the account exists. The code is valid for 10 minutes and allows 5 attempts. **Delivery depends on `OTP_DELIVERY`**: until an SMS/e-mail provider is configured, production deployments cannot deliver codes. Staff passwords are reset by an administrator.',
      tags: ['Auth'],
      access: { type: 'public' },
      rateLimit: limiters.accountFlow,
      request: {
        body: forgotPasswordBodySchema,
        bodyExamples: { phone: { summary: 'By phone', value: { identifier: '9841234567' } } },
      },
      responses: {
        202: {
          description: 'Accepted (always)',
          schema: messageSchema,
          example: messageExample('If an account exists, a code has been sent.'),
        },
      },
      handler: c.forgotPassword,
    },
    {
      method: 'post',
      path: '/auth/password/reset',
      operationId: 'resetPassword',
      summary: 'Finish a password reset',
      description:
        'Sets a new password using the code. Success signs the account out everywhere. A wrong, expired or used code is `VALIDATION_FAILED` with `details[0].code = RESET_CODE_INVALID`.',
      tags: ['Auth'],
      access: { type: 'public' },
      rateLimit: limiters.accountFlow,
      request: {
        body: resetPasswordBodySchema,
        bodyExamples: {
          reset: {
            summary: 'Reset',
            value: {
              identifier: '9841234567',
              code: '482915',
              newPassword: 'a-brand-new-passphrase',
            },
          },
        },
      },
      responses: {
        200: {
          description: 'Password updated',
          schema: messageSchema,
          example: messageExample('Password updated. Please sign in with your new password.'),
        },
      },
      handler: c.resetPassword,
    },
    {
      method: 'post',
      path: '/auth/password/change',
      operationId: 'changePassword',
      summary: 'Change own password',
      description:
        'Requires the current password. Signs out every OTHER session. This is also the call that completes the forced change for staff who signed in with a temporary password (staff passwords need at least 12 characters).',
      tags: ['Auth'],
      access: { type: 'authenticated', allowPasswordChangePending: true },
      request: {
        body: changePasswordBodySchema,
        bodyExamples: {
          change: {
            summary: 'Change',
            value: {
              currentPassword: 'temporary-password-123',
              newPassword: 'a-long-and-unique-passphrase',
            },
          },
        },
      },
      responses: {
        200: {
          description: 'Password changed',
          schema: messageSchema,
          example: messageExample('Password changed. Other devices were signed out.'),
        },
      },
      handler: c.changePassword,
    },
  ];
}
