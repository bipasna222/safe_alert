import { z } from 'zod';
import type { RouteSpec } from '../../openapi/registry.js';
import { okBody } from '../../openapi/schemas.js';
import { messageSchema } from '../auth/auth.dto.js';
import { deviceSchema } from './profile.dto.js';
import { createProfileController } from './profile.controller.js';
import type { ProfileService } from './profile.service.js';
import {
  installationParamsSchema,
  registerDeviceBodySchema,
  updateProfileBodySchema,
} from './profile.validation.js';
import { ownProfileSchema } from './user.dto.js';

const exampleProfile = {
  id: '6772a1f2c4e1b2a3d4e5f601',
  role: 'citizen',
  displayName: 'Sita Gurung',
  phone: '+9779841234567',
  phoneVerified: false,
  pseudonym: 'Citizen-9F3A1C0B27',
  language: 'ne',
  homeArea: { districtCode: 'KTM' },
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
const exampleDevice = {
  installationId: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
  platform: 'android',
  appVersion: '1.0.0',
  permissions: {
    notifications: 'granted',
    criticalAlerts: 'denied',
    location: 'when_in_use',
    batteryOptimized: true,
  },
  isActive: true,
  lastSeenAt: '2026-12-29T10:15:00.000Z',
};

export function profileRoutes(profile: ProfileService): RouteSpec[] {
  const c = createProfileController(profile);
  return [
    {
      method: 'get',
      path: '/me',
      operationId: 'getMyProfile',
      summary: 'Get my profile',
      description:
        'The signed-in user’s own profile. Works while a forced password change is pending, so the app can detect it (`mustChangePassword`).',
      tags: ['Profile'],
      access: { type: 'authenticated', allowPasswordChangePending: true },
      responses: {
        200: { description: 'Profile', schema: ownProfileSchema, example: okBody(exampleProfile) },
      },
      handler: c.getMe,
    },
    {
      method: 'patch',
      path: '/me',
      operationId: 'updateMyProfile',
      summary: 'Update my profile',
      description:
        'Changes display name, language or home area. Phone and e-mail cannot be changed here: they are login/recovery identifiers and will require verification.',
      tags: ['Profile'],
      access: { type: 'authenticated' },
      request: {
        body: updateProfileBodySchema,
        bodyExamples: {
          rename: {
            summary: 'Change name and language',
            value: { displayName: 'Sita G.', language: 'en' },
          },
        },
      },
      responses: {
        200: {
          description: 'Updated profile',
          schema: ownProfileSchema,
          example: okBody({ ...exampleProfile, displayName: 'Sita G.', language: 'en' }),
        },
      },
      handler: c.updateMe,
    },
    {
      method: 'get',
      path: '/me/devices',
      operationId: 'listMyDevices',
      summary: 'List my registered devices',
      description: 'FCM tokens are write-only and never returned.',
      tags: ['Profile'],
      access: { type: 'permission', permission: 'device:register' },
      responses: {
        200: {
          description: 'Devices',
          schema: z.array(deviceSchema),
          example: okBody([exampleDevice]),
        },
      },
      handler: c.listDevices,
    },
    {
      method: 'put',
      path: '/me/devices',
      operationId: 'registerMyDevice',
      summary: 'Register or refresh a device (FCM token)',
      description:
        'Call after sign-in and whenever Firebase rotates the token or the user changes notification/location permissions. Idempotent per `installationId`. If the same FCM token was registered under another account, that registration is removed.',
      tags: ['Profile'],
      access: { type: 'permission', permission: 'device:register' },
      request: {
        body: registerDeviceBodySchema,
        bodyExamples: {
          android: {
            summary: 'Android device',
            value: {
              installationId: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
              platform: 'android',
              fcmToken: 'fGx0example-token-from-firebase-messaging-sdk:APA91bExample',
              appVersion: '1.0.0',
              permissions: {
                notifications: 'granted',
                criticalAlerts: 'denied',
                location: 'when_in_use',
                batteryOptimized: true,
              },
            },
          },
        },
      },
      responses: {
        200: { description: 'Registered', schema: deviceSchema, example: okBody(exampleDevice) },
      },
      handler: c.registerDevice,
    },
    {
      method: 'delete',
      path: '/me/devices/:installationId',
      operationId: 'removeMyDevice',
      summary: 'Remove a device',
      tags: ['Profile'],
      access: { type: 'permission', permission: 'device:register' },
      request: { params: installationParamsSchema },
      responses: {
        200: {
          description: 'Removed',
          schema: messageSchema,
          example: okBody({ message: 'Device removed' }),
        },
        404: { description: '`DEVICE_NOT_FOUND`' },
      },
      handler: c.removeDevice,
    },
  ];
}
