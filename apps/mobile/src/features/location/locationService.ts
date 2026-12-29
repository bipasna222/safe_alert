import * as Location from 'expo-location';
import { Linking } from 'react-native';
import { classifyDeviceFix, type LocationSource } from '@/utils/geo';

/**
 * Device location, wrapped so screens deal with four clear permission states and a small set
 * of failure reasons instead of raw platform responses.
 */

export type PermissionState = 'undetermined' | 'granted' | 'denied' | 'blocked';

export interface LocationPermission {
  state: PermissionState;
  /** Only an approximate position is allowed (Android "coarse", iOS "reduced accuracy"). */
  approximate: boolean;
}

/** Where the *reporter* is. Distinct from the incident location, which may be elsewhere. */
export interface DeviceFix {
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  /** `gps` or `network`; never `manual` (a device fix is never placed by hand). */
  source: Exclude<LocationSource, 'manual'>;
  capturedAt: number;
}

export type LocationFailure = 'permission' | 'services_disabled' | 'timeout' | 'unavailable';

export class LocationError extends Error {
  constructor(readonly reason: LocationFailure) {
    super(`Location unavailable: ${reason}`);
    this.name = 'LocationError';
  }
}

function toPermission(response: Location.LocationPermissionResponse): LocationPermission {
  const approximate = response.android?.accuracy === 'coarse' || response.ios?.accuracy === 'reduced';
  if (response.granted) return { state: 'granted', approximate };
  if (response.status === Location.PermissionStatus.UNDETERMINED) return { state: 'undetermined', approximate: false };
  return { state: response.canAskAgain ? 'denied' : 'blocked', approximate: false };
}

export async function getLocationPermission(): Promise<LocationPermission> {
  return toPermission(await Location.getForegroundPermissionsAsync());
}

export async function requestLocationPermission(): Promise<LocationPermission> {
  return toPermission(await Location.requestForegroundPermissionsAsync());
}

export const openAppSettings = (): Promise<void> => Linking.openSettings();

const FIX_TIMEOUT_MS = 15_000;
/** A remembered fix is acceptable as a fallback only if it is recent. */
const LAST_KNOWN_MAX_AGE_MS = 2 * 60_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new LocationError('timeout')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

function toFix(object: Location.LocationObject, approximate: boolean): DeviceFix {
  const accuracyMeters = object.coords.accuracy ?? null;
  return {
    latitude: object.coords.latitude,
    longitude: object.coords.longitude,
    accuracyMeters,
    source: classifyDeviceFix({ accuracyMeters, coarsePermission: approximate }) === 'network' ? 'network' : 'gps',
    capturedAt: object.timestamp,
  };
}

/**
 * The reporter's current position. Asks the platform for a high-accuracy fix, and if that
 * takes too long (indoors, deep valleys) falls back to a recent remembered fix.
 */
export async function getCurrentFix(): Promise<DeviceFix> {
  const permission = await getLocationPermission();
  if (permission.state !== 'granted') throw new LocationError('permission');
  if (!(await Location.hasServicesEnabledAsync())) throw new LocationError('services_disabled');

  try {
    const current = await withTimeout(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }), FIX_TIMEOUT_MS);
    return toFix(current, permission.approximate);
  } catch (error) {
    const lastKnown = await Location.getLastKnownPositionAsync({ maxAge: LAST_KNOWN_MAX_AGE_MS }).catch(() => null);
    if (lastKnown) return toFix(lastKnown, permission.approximate);
    if (error instanceof LocationError) throw error;
    throw new LocationError('unavailable');
  }
}

/** Backend `DeviceToken.permissions.location` vocabulary. */
export function devicePermissionValue(permission: LocationPermission): 'none' | 'when_in_use' {
  return permission.state === 'granted' ? 'when_in_use' : 'none';
}
