import { z } from 'zod';
import { homeAreaSchema, languageSchema } from '../../utils/validation.js';
import {
  DEVICE_PLATFORMS,
  LOCATION_PERMISSIONS,
  NOTIFICATION_PERMISSIONS,
} from '../notifications/deviceToken.model.js';

/** Only fields that are safe to change without re-verification. Phone/e-mail changes are NOT here (they will need OTP verification). */
export const updateProfileBodySchema = z
  .object({
    displayName: z.string().trim().min(2).max(80).optional(),
    language: languageSchema.optional(),
    homeArea: homeAreaSchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'at least one field is required');

export const registerDeviceBodySchema = z
  .object({
    installationId: z.string().trim().min(8).max(100).meta({
      description: 'Random id the app generates once per install',
      example: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
    }),
    platform: z.enum(DEVICE_PLATFORMS),
    fcmToken: z
      .string()
      .trim()
      .min(20)
      .max(4096)
      .meta({ description: 'Firebase Cloud Messaging registration token' }),
    appVersion: z.string().trim().max(30).optional(),
    osVersion: z.string().trim().max(30).optional(),
    locale: z.string().trim().max(20).optional(),
    permissions: z
      .object({
        notifications: z.enum(NOTIFICATION_PERMISSIONS).optional(),
        criticalAlerts: z.enum(NOTIFICATION_PERMISSIONS).optional(),
        location: z.enum(LOCATION_PERMISSIONS).optional(),
        batteryOptimized: z.boolean().optional(),
      })
      .strict()
      .optional()
      .meta({
        description:
          'What this device can currently do. Used to tell officials honestly how many people critical alerts can reach.',
      }),
  })
  .strict();

export const installationParamsSchema = z.object({
  installationId: z.string().trim().min(8).max(100),
});
