import { z } from 'zod';
import { isoDate } from '../../openapi/schemas.js';
import {
  DEVICE_PLATFORMS,
  LOCATION_PERMISSIONS,
  NOTIFICATION_PERMISSIONS,
  type IDeviceToken,
} from '../notifications/deviceToken.model.js';

export const deviceSchema = z
  .object({
    installationId: z.string(),
    platform: z.enum(DEVICE_PLATFORMS),
    appVersion: z.string().optional(),
    osVersion: z.string().optional(),
    locale: z.string().optional(),
    permissions: z.object({
      notifications: z.enum(NOTIFICATION_PERMISSIONS),
      criticalAlerts: z.enum(NOTIFICATION_PERMISSIONS),
      location: z.enum(LOCATION_PERMISSIONS),
      batteryOptimized: z.boolean().optional(),
    }),
    isActive: z.boolean(),
    lastSeenAt: isoDate,
  })
  .meta({ id: 'Device' });

/** The FCM token itself is write-only: it is never returned by any endpoint. */
export function toDeviceDto(device: IDeviceToken): z.output<typeof deviceSchema> {
  return {
    installationId: device.installationId,
    platform: device.platform,
    ...(device.appVersion ? { appVersion: device.appVersion } : {}),
    ...(device.osVersion ? { osVersion: device.osVersion } : {}),
    ...(device.locale ? { locale: device.locale } : {}),
    permissions: {
      notifications: device.permissions.notifications,
      criticalAlerts: device.permissions.criticalAlerts,
      location: device.permissions.location,
      ...(device.permissions.batteryOptimized === undefined
        ? {}
        : { batteryOptimized: device.permissions.batteryOptimized }),
    },
    isActive: device.isActive,
    lastSeenAt: device.lastSeenAt.toISOString(),
  };
}
