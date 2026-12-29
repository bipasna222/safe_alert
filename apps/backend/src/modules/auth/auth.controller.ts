import type { Request, Response } from 'express';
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
export function createAuthController(auth: AuthService) {
  return {
    async register(req: Request, res: Response): Promise<void> {
      const body = getValidated<typeof registerBodySchema>(req, 'body');
      noStore(res);
      sendSuccess(res, await auth.registerCitizen(body, clientMeta(req)), { status: 201 });
    },

    async login(req: Request, res: Response): Promise<void> {
      const body = getValidated<typeof loginBodySchema>(req, 'body');
      noStore(res);
      sendSuccess(res, await auth.loginCitizen(body, clientMeta(req)));
    },

    async staffLogin(req: Request, res: Response): Promise<void> {
      const body = getValidated<typeof staffLoginBodySchema>(req, 'body');
      noStore(res);
      sendSuccess(res, await auth.loginStaff(body, clientMeta(req)));
    },

    async refresh(req: Request, res: Response): Promise<void> {
      const { refreshToken } = getValidated<typeof refreshBodySchema>(req, 'body');
      noStore(res);
      sendSuccess(res, await auth.refresh(refreshToken, clientMeta(req)));
    },

    async logout(req: Request, res: Response): Promise<void> {
      const body = getValidated<typeof logoutBodySchema>(req, 'body');
      await auth.logout(requireAuth(req), body.installationId);
      sendSuccess(res, { message: 'Signed out' });
    },

    async logoutAll(req: Request, res: Response): Promise<void> {
      const revoked = await auth.logoutAll(requireAuth(req));
      sendSuccess(res, { message: 'Signed out of all devices', sessionsRevoked: revoked });
    },

    async forgotPassword(req: Request, res: Response): Promise<void> {
      const body = getValidated<typeof forgotPasswordBodySchema>(req, 'body');
      await auth.requestPasswordReset(body);
      // Identical answer whether or not the account exists.
      sendSuccess(res, { message: 'If an account exists, a code has been sent.' }, { status: 202 });
    },

    async resetPassword(req: Request, res: Response): Promise<void> {
      const body = getValidated<typeof resetPasswordBodySchema>(req, 'body');
      await auth.resetPassword(body, clientMeta(req));
      sendSuccess(res, { message: 'Password updated. Please sign in with your new password.' });
    },

    async changePassword(req: Request, res: Response): Promise<void> {
      const body = getValidated<typeof changePasswordBodySchema>(req, 'body');
      await auth.changePassword(requireAuth(req), body, clientMeta(req));
      sendSuccess(res, { message: 'Password changed. Other devices were signed out.' });
    },
  };
}
