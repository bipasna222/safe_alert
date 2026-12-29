import type { Request, Response } from 'express';
import { AuthenticationError, ForbiddenError } from '../../errors/AppError.js';
import { getValidated } from '../../middleware/validate.js';
import { requireAuth } from '../../middleware/authenticate.js';
import { clientMeta, noStore, sendSuccess } from '../../utils/http.js';
import type { AuthService } from './auth.service.js';
import type {
  changePasswordBodySchema,
  forgotPasswordBodySchema,
  loginBodySchema,
  logoutBodySchema,
  refreshBodySchema,
  registerBodySchema,
  resetPasswordBodySchema,
  staffLoginBodySchema,
} from './auth.validation.js';

/** HTTP adapters for authentication use-cases. No business rules live here. */
const REFRESH_COOKIE = 'safealert_refresh';
const CLIENT_HEADER = 'x-safealert-client';

function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.get('cookie') ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return undefined;
}

export interface CookieSettings {
  /** `Secure` is on outside local development; browsers refuse Secure cookies over plain HTTP. */
  secure: boolean;
  staffRefreshTtlSeconds: number;
}

export function createAuthController(auth: AuthService, cookies: CookieSettings) {
  /**
   * The refresh token travels as an HttpOnly cookie for web dashboards: JavaScript on the page
   * (including injected script) can never read it. SameSite=Strict plus a required custom header
   * on the only endpoint that accepts it keeps cross-site requests from using it (CSRF).
   */
  const setRefreshCookie = (res: Response, token: string) =>
    res.cookie(REFRESH_COOKIE, token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: cookies.secure,
      path: '/api/v1/auth',
      maxAge: cookies.staffRefreshTtlSeconds * 1000,
    });
  const clearRefreshCookie = (res: Response) =>
    res.clearCookie(REFRESH_COOKIE, {
      httpOnly: true,
      sameSite: 'strict',
      secure: cookies.secure,
      path: '/api/v1/auth',
    });

  return {
    register: async (req: Request, res: Response): Promise<void> => {
      const body = getValidated<typeof registerBodySchema>(req, 'body');
      noStore(res);
      sendSuccess(res, await auth.registerCitizen(body, clientMeta(req)), { status: 201 });
    },

    login: async (req: Request, res: Response): Promise<void> => {
      const body = getValidated<typeof loginBodySchema>(req, 'body');
      noStore(res);
      sendSuccess(res, await auth.loginCitizen(body, clientMeta(req)));
    },

    staffLogin: async (req: Request, res: Response): Promise<void> => {
      const body = getValidated<typeof staffLoginBodySchema>(req, 'body');
      noStore(res);
      const result = await auth.loginStaff(body, clientMeta(req));
      if (body.refreshTransport === 'cookie') {
        setRefreshCookie(res, result.tokens.refreshToken);
        const { refreshToken: _omitted, ...tokens } = result.tokens;
        sendSuccess(res, { user: result.user, tokens });
        return;
      }
      sendSuccess(res, result);
    },

    refresh: async (req: Request, res: Response): Promise<void> => {
      const { refreshToken } = getValidated<typeof refreshBodySchema>(req, 'body');
      noStore(res);
      if (refreshToken) {
        sendSuccess(res, await auth.refresh(refreshToken, clientMeta(req)));
        return;
      }
      const fromCookie = readCookie(req, REFRESH_COOKIE);
      if (!fromCookie)
        throw new AuthenticationError('Invalid refresh token', 'AUTH_REFRESH_INVALID');
      if (req.get(CLIENT_HEADER) !== 'dashboard') {
        throw new ForbiddenError('Missing X-SafeAlert-Client header', 'CLIENT_HEADER_REQUIRED');
      }
      try {
        const tokens = await auth.refresh(fromCookie, clientMeta(req));
        setRefreshCookie(res, tokens.refreshToken);
        const { refreshToken: _omitted, ...rest } = tokens;
        sendSuccess(res, rest);
      } catch (error) {
        clearRefreshCookie(res); // a dead cookie must not keep being sent
        throw error;
      }
    },

    logout: async (req: Request, res: Response): Promise<void> => {
      const body = getValidated<typeof logoutBodySchema>(req, 'body');
      await auth.logout(requireAuth(req), body.installationId);
      clearRefreshCookie(res);
      sendSuccess(res, { message: 'Signed out' });
    },

    logoutAll: async (req: Request, res: Response): Promise<void> => {
      const revoked = await auth.logoutAll(requireAuth(req));
      sendSuccess(res, { message: 'Signed out of all devices', sessionsRevoked: revoked });
    },

    forgotPassword: async (req: Request, res: Response): Promise<void> => {
      const body = getValidated<typeof forgotPasswordBodySchema>(req, 'body');
      await auth.requestPasswordReset(body);
      // Identical answer whether or not the account exists.
      sendSuccess(res, { message: 'If an account exists, a code has been sent.' }, { status: 202 });
    },

    resetPassword: async (req: Request, res: Response): Promise<void> => {
      const body = getValidated<typeof resetPasswordBodySchema>(req, 'body');
      await auth.resetPassword(body, clientMeta(req));
      sendSuccess(res, { message: 'Password updated. Please sign in with your new password.' });
    },

    changePassword: async (req: Request, res: Response): Promise<void> => {
      const body = getValidated<typeof changePasswordBodySchema>(req, 'body');
      await auth.changePassword(requireAuth(req), body, clientMeta(req));
      sendSuccess(res, { message: 'Password changed. Other devices were signed out.' });
    },
  };
}
