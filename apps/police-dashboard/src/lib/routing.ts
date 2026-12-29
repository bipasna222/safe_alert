/**
 * Road route and ETA. If `VITE_ROUTING_URL` points at an OSRM-compatible server (self-hosted:
 * officer and incident positions are sensitive and must not go to a public demo service), the
 * route follows real roads. Otherwise a straight-line estimate is shown and labelled as such.
 */
import { distanceMeters, estimateArrival, type LngLat } from './geo';

export interface Route {
  meters: number;
  seconds: number;
  /** Leaflet order [lat, lng]. */
  path: [number, number][];
  source: 'road' | 'estimate';
}

const ROUTING_URL = (import.meta.env.VITE_ROUTING_URL as string | undefined)?.replace(/\/$/, '');
export const roadRoutingConfigured = (): boolean => Boolean(ROUTING_URL);

export function straightLine(from: LngLat, to: LngLat): Route {
  const { roadMeters, seconds } = estimateArrival(distanceMeters(from, to));
  return { meters: roadMeters, seconds, path: [[from[1], from[0]], [to[1], to[0]]], source: 'estimate' };
}

/** OSRM `route` service: /route/v1/driving/{lng},{lat};{lng},{lat}?overview=simplified&geometries=geojson */
export async function fetchRoute(from: LngLat, to: LngLat, signal?: AbortSignal, base = ROUTING_URL): Promise<Route> {
  if (!base) return straightLine(from, to);
  try {
    const url = `${base}/route/v1/driving/${from[0]},${from[1]};${to[0]},${to[1]}?overview=simplified&geometries=geojson`;
    const res = await fetch(url, signal ? { signal } : {});
    const body = (await res.json()) as { code?: string; routes?: { distance: number; duration: number; geometry: { coordinates: LngLat[] } }[] };
    const route = body.routes?.[0];
    if (!res.ok || body.code !== 'Ok' || !route) return straightLine(from, to);
    return { meters: route.distance, seconds: Math.round(route.duration), path: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]), source: 'road' };
  } catch (error) {
    if ((error as { name?: string }).name === 'AbortError') throw error;
    return straightLine(from, to); // routing is an aid; never block dispatch on it
  }
}
