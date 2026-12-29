/** [longitude, latitude], the GeoJSON order. */
export type LngLat = [number, number];
export const NEPAL_CENTER: [number, number] = [28.3949, 84.124]; // Leaflet order: [lat, lng]

/** Great-circle distance in metres. */
export function distanceMeters([lng1, lat1]: LngLat, [lng2, lat2]: LngLat): number {
  const R = 6_371_008.8, rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad, dLng = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Rough arrival estimate when no road-routing service is configured: straight-line distance ×
 * a road-detour factor, at an average urban response speed. Always labelled as an estimate.
 */
export const ROAD_FACTOR = 1.35;
export const AVERAGE_SPEED_KMH = 30;
export function estimateArrival(meters: number): { roadMeters: number; seconds: number } {
  const roadMeters = meters * ROAD_FACTOR;
  return { roadMeters, seconds: Math.round(roadMeters / ((AVERAGE_SPEED_KMH * 1000) / 3600)) };
}

export const formatDistance = (m: number): string => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`);
export function formatDuration(seconds: number): string {
  if (seconds < 60) return '< 1 min';
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
export function formatAge(seconds?: number): string {
  if (seconds === undefined) return 'no position';
  if (seconds < 60) return `${seconds} s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  return `${Math.floor(seconds / 3600)} h ago`;
}
export const ageSeconds = (iso: string | undefined, now = Date.now()): number | undefined => (iso ? Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000)) : undefined);
