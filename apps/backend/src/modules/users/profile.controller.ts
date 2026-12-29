import type { Request, Response } from 'express';
import { requireAuth } from '../../middleware/authenticate.js';
import { getValidated } from '../../middleware/validate.js';
import { sendSuccess } from '../../utils/http.js';
import type { ProfileService } from './profile.service.js';
import type {
  installationParamsSchema,
  registerDeviceBodySchema,
  updateProfileBodySchema,
} from './profile.validation.js';

export function createProfileController(profile: ProfileService) {
  return {
    getMe: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(res, await profile.getOwn(requireAuth(req).userId));
    },
    updateMe: async (req: Request, res: Response): Promise<void> => {
      const body = getValidated<typeof updateProfileBodySchema>(req, 'body');
      sendSuccess(res, await profile.updateOwn(requireAuth(req).userId, body));
    },
    listDevices: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(res, await profile.listDevices(requireAuth(req).userId));
    },
    registerDevice: async (req: Request, res: Response): Promise<void> => {
      const body = getValidated<typeof registerDeviceBodySchema>(req, 'body');
      sendSuccess(res, await profile.registerDevice(requireAuth(req).userId, body));
    },
    removeDevice: async (req: Request, res: Response): Promise<void> => {
      const { installationId } = getValidated<typeof installationParamsSchema>(req, 'params');
      await profile.removeDevice(requireAuth(req).userId, installationId);
      sendSuccess(res, { message: 'Device removed' });
    },
  };
}
