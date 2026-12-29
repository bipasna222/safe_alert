import { LIMITS } from '@/config/limits';

export interface LatLng {
  latitude: number;
  longitude: number;
}

/** Kathmandu: only used as the initial map camera when nothing better is known. Never submitted. */
export const NEPAL_CENTER: LatLng = { latitude: 28.3949, longitude: 84.124 };
export const KATHMANDU: LatLng = { latitude: 27.7172, longitude: 85.324 };

/** Generous bounding box around Nepal. Used only to *warn*, never to block. */
const NEPAL_BOUNDS = { minLat: 26.3, maxLat: 30.5, minLng: 80.0, maxLng: 88.3 };

export function isValidCoordinate({ latitude, longitude }: LatLng): boolean {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

export function isNearNepal({ latitude, longitude }: LatLng): boolean {
  return (
    latitude >= NEPAL_BOUNDS.minLat &&
    latitude <= NEPAL_BOUNDS.maxLat &&
    longitude >= NEPAL_BOUNDS.minLng &&
    longitude <= NEPAL_BOUNDS.maxLng
  );
}

const EARTH_RADIUS_M = 6_371_008.8;
const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in metres. */
export function distanceMeters(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Moves a point by metres north/east. Used by the accessible "nudge the pin" controls. */
export function offsetMeters(point: LatLng, northMeters: number, eastMeters: number): LatLng {
  const dLat = (northMeters / EARTH_RADIUS_M) * (180 / Math.PI);
  const dLng = (eastMeters / (EARTH_RADIUS_M * Math.cos(toRad(point.latitude)))) * (180 / Math.PI);
  return { latitude: point.latitude + dLat, longitude: point.longitude + dLng };
}

export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.max(1, Math.round(meters / 10) * 10)} m`;
  const km = meters / 1000;
  return `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
}

/** Rounded for display and screen readers; the full-precision value is what gets submitted. */
export function formatCoordinates({ latitude, longitude }: LatLng): string {
  return `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
}

/** Backend `locationSource` values (apps/backend LOCATION_SOURCES). */
export type LocationSource = 'gps' | 'manual' | 'network';

/**
 * How trustworthy is a device fix, in the backend's vocabulary?
 *  - approximate permission (Android "coarse"), or an accuracy radius too large for satellite
 *    GPS, means the position came from cell towers / Wi-Fi: `network`;
 *  - otherwise `gps`.
 * A pin the person placed or moved by hand is `manual` and is decided elsewhere.
 */
export function classifyDeviceFix(input: { accuracyMeters?: number | null; coarsePermission?: boolean }): LocationSource {
  if (input.coarsePermission) return 'network';
  if (input.accuracyMeters != null && input.accuracyMeters > LIMITS.networkAccuracyMeters) return 'network';
  return 'gps';
}

export const isPoorAccuracy = (accuracyMeters: number | null | undefined): boolean =>
  accuracyMeters != null && accuracyMeters > LIMITS.poorAccuracyMeters;
