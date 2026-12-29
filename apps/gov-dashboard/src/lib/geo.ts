/** Client-side geometry helpers. They give instant feedback; the SERVER re-validates everything. */
import type { PolygonGeometry } from '../api/types';

/** [longitude, latitude], the GeoJSON order. */
export type LngLat = [number, number];
export const NEPAL_CENTER: [number, number] = [28.3949, 84.124]; // Leaflet order: [lat, lng]
const NEPAL = { minLng: 79.9, maxLng: 88.3, minLat: 26.2, maxLat: 30.6 };
export const MIN_VERTICES = 3;
export const MAX_VERTICES = 2000;

const cross = (a: LngLat, b: LngLat, c: LngLat) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const sign = (n: number) => (n > 0 ? 1 : n < 0 ? -1 : 0);
const within = (a: LngLat, b: LngLat, c: LngLat) => Math.min(a[0], b[0]) <= c[0] && c[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= c[1] && c[1] <= Math.max(a[1], b[1]);

export function segmentsIntersect(p1: LngLat, p2: LngLat, p3: LngLat, p4: LngLat): boolean {
  const o1 = sign(cross(p1, p2, p3)), o2 = sign(cross(p1, p2, p4)), o3 = sign(cross(p3, p4, p1)), o4 = sign(cross(p3, p4, p2));
  if (o1 !== o2 && o3 !== o4) return true;
  return (o1 === 0 && within(p1, p2, p3)) || (o2 === 0 && within(p1, p2, p4)) || (o3 === 0 && within(p3, p4, p1)) || (o4 === 0 && within(p3, p4, p2));
}

/** True if any two non-adjacent edges of the ring (given WITHOUT the closing vertex) touch. */
export function selfIntersects(ring: LngLat[]): boolean {
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue; // neighbours share a vertex
      if (segmentsIntersect(ring[i] as LngLat, ring[(i + 1) % n] as LngLat, ring[j] as LngLat, ring[(j + 1) % n] as LngLat)) return true;
    }
  }
  return false;
}

/** Spherical area in km² (same formula as the server). */
export function ringAreaKm2(ring: LngLat[]): number {
  const R = 6371.0088, rad = Math.PI / 180;
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [l1, p1] = ring[i] as LngLat;
    const [l2, p2] = ring[(i + 1) % ring.length] as LngLat;
    sum += (l2 - l1) * rad * (2 + Math.sin(p1 * rad) + Math.sin(p2 * rad));
  }
  return Math.abs((sum * R * R) / 2);
}

export interface Problem { polygon: number; message: string }

/** Human-readable problems with a set of drawn polygons (empty = looks fine). */
export function validatePolygons(polygons: LngLat[][]): Problem[] {
  const problems: Problem[] = [];
  if (polygons.length === 0) return [{ polygon: -1, message: 'Draw at least one polygon on the map.' }];
  polygons.forEach((ring, polygon) => {
    const label = polygons.length > 1 ? `Polygon ${polygon + 1}: ` : '';
    if (ring.length < MIN_VERTICES) return void problems.push({ polygon, message: `${label}needs at least ${MIN_VERTICES} points.` });
    if (ring.some(([lng, lat]) => lng < NEPAL.minLng || lng > NEPAL.maxLng || lat < NEPAL.minLat || lat > NEPAL.maxLat)) problems.push({ polygon, message: `${label}has points outside Nepal.` });
    if (selfIntersects(ring)) problems.push({ polygon, message: `${label}the boundary crosses itself. Move the points so the outline does not cross.` });
    else if (ringAreaKm2(ring) === 0) problems.push({ polygon, message: `${label}has no area (the points are in a straight line).` });
  });
  const vertices = polygons.reduce((n, r) => n + r.length, 0);
  if (vertices > MAX_VERTICES) problems.push({ polygon: -1, message: `Too many points (${vertices}); the limit is ${MAX_VERTICES}.` });
  return problems;
}

/** Drawn rings → GeoJSON Polygon (one ring) or MultiPolygon. Rings are closed here. */
export function toGeometry(polygons: LngLat[][]): PolygonGeometry {
  const closed = polygons.map((ring) => [...ring, ring[0] as LngLat]);
  return closed.length === 1 ? { type: 'Polygon', coordinates: [closed[0]] } : { type: 'MultiPolygon', coordinates: closed.map((ring) => [ring]) };
}

/** GeoJSON → editable rings. Returns null if it has holes (the editor cannot edit those safely). */
export function fromGeometry(geometry: PolygonGeometry): LngLat[][] | null {
  const polys = (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) as LngLat[][][];
  if (polys.some((rings) => rings.length !== 1)) return null;
  return polys.map((rings) => (rings[0] as LngLat[]).slice(0, -1));
}

export const totalAreaKm2 = (polygons: LngLat[][]): number => polygons.reduce((sum, ring) => sum + (ring.length >= 3 ? ringAreaKm2(ring) : 0), 0);
