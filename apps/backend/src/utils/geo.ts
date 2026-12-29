/**
 * Geographic helpers.
 *
 * Conventions: GeoJSON order `[longitude, latitude]`, WGS 84. Everything here is pure and
 * synchronous so it can be used from Mongoose validators, services and tests alike.
 */

export type Position = [number, number];
export type Ring = Position[];
export type PolygonCoordinates = Ring[];
export type MultiPolygonCoordinates = PolygonCoordinates[];

export interface PolygonalGeometry {
  type: 'Polygon' | 'MultiPolygon';
  coordinates: PolygonCoordinates | MultiPolygonCoordinates;
}

/**
 * Generous bounding box around Nepal. It is a sanity check that catches swapped lat/lng and
 * obviously wrong coordinates (e.g. 0,0); it is not a border. Tighten later with the real
 * national boundary polygon if required.
 */
export const NEPAL_BBOX = { minLng: 79.9, maxLng: 88.3, minLat: 26.2, maxLat: 30.6 } as const;

/** Hard cap on vertices in a hazard-zone geometry (keeps audience queries fast). */
export const MAX_ZONE_VERTICES = 2000;
/** Smallest/largest plausible zone. Policy thresholds (e.g. "large area" approval) come later. */
export const MIN_ZONE_AREA_KM2 = 0.001;
export const MAX_ZONE_AREA_KM2 = 60_000;

const EARTH_RADIUS_KM = 6371.0088;

export function isValidPosition(value: unknown): value is Position {
  if (!Array.isArray(value) || value.length !== 2) return false;
  const [lng, lat] = value as unknown[];
  return (
    typeof lng === 'number' &&
    typeof lat === 'number' &&
    Number.isFinite(lng) &&
    Number.isFinite(lat) &&
    lng >= -180 &&
    lng <= 180 &&
    lat >= -90 &&
    lat <= 90
  );
}

export function isWithinNepalBounds(position: Position): boolean {
  const [lng, lat] = position;
  return (
    lng >= NEPAL_BBOX.minLng &&
    lng <= NEPAL_BBOX.maxLng &&
    lat >= NEPAL_BBOX.minLat &&
    lat <= NEPAL_BBOX.maxLat
  );
}

/** Validation for a Point's coordinates, including the Nepal sanity box. */
export function checkPointCoordinates(value: unknown): string | null {
  if (!isValidPosition(value))
    return 'coordinates must be [longitude, latitude] within valid ranges';
  if (!isWithinNepalBounds(value))
    return 'coordinates are outside Nepal (is longitude/latitude swapped?)';
  return null;
}

// ---------------------------------------------------------------------------------------------
// Polygon validation
// ---------------------------------------------------------------------------------------------

interface Segment {
  a: Position;
  b: Position;
  ring: number;
  index: number;
  ringSegmentCount: number;
}

function orientation(a: Position, b: Position, c: Position): -1 | 0 | 1 {
  const value = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  return value > 0 ? 1 : value < 0 ? -1 : 0;
}

function withinSegmentBox(a: Position, b: Position, c: Position): boolean {
  return (
    Math.min(a[0], b[0]) <= c[0] &&
    c[0] <= Math.max(a[0], b[0]) &&
    Math.min(a[1], b[1]) <= c[1] &&
    c[1] <= Math.max(a[1], b[1])
  );
}

/** True when the closed segments share at least one point (touching counts). */
export function segmentsIntersect(p1: Position, p2: Position, p3: Position, p4: Position): boolean {
  const o1 = orientation(p1, p2, p3);
  const o2 = orientation(p1, p2, p4);
  const o3 = orientation(p3, p4, p1);
  const o4 = orientation(p3, p4, p2);
  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && withinSegmentBox(p1, p2, p3)) return true;
  if (o2 === 0 && withinSegmentBox(p1, p2, p4)) return true;
  if (o3 === 0 && withinSegmentBox(p3, p4, p1)) return true;
  if (o4 === 0 && withinSegmentBox(p3, p4, p2)) return true;
  return false;
}

function pointInRing(point: Position, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i] as Position;
    const [xj, yj] = ring[j] as Position;
    const crosses =
      yi > point[1] !== yj > point[1] && point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

/** Shoelace signed area in degrees² (positive = counter-clockwise). Used for winding only. */
function signedPlanarArea(ring: Ring): number {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, y1] = ring[i] as Position;
    const [x2, y2] = ring[i + 1] as Position;
    sum += x1 * y2 - x2 * y1;
  }
  return sum / 2;
}

function asPolygons(geometry: PolygonalGeometry): PolygonCoordinates[] {
  return geometry.type === 'Polygon'
    ? [geometry.coordinates as PolygonCoordinates]
    : (geometry.coordinates as MultiPolygonCoordinates);
}

export interface GeometryCheck {
  valid: boolean;
  errors: string[];
  vertexCount: number;
}

/**
 * Structural validation of a Polygon/MultiPolygon hazard-zone geometry.
 *
 * Checks: shape, coordinate ranges, Nepal sanity box, closed rings with at least 4 positions,
 * no repeated consecutive vertices, non-zero area, holes inside their exterior ring, no
 * self-intersections or crossings between any rings, and the vertex cap.
 *
 * Not checked (MongoDB's own 2dsphere validation rejects the worst cases on insert): a whole
 * polygon nested inside another polygon of a MultiPolygon without touching it.
 */
export function validatePolygonalGeometry(input: unknown): GeometryCheck {
  const errors: string[] = [];
  const fail = (message: string): GeometryCheck => ({
    valid: false,
    errors: [...errors, message],
    vertexCount: 0,
  });

  if (typeof input !== 'object' || input === null) return fail('geometry must be an object');
  const geometry = input as { type?: unknown; coordinates?: unknown };
  if (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') {
    return fail('geometry.type must be "Polygon" or "MultiPolygon"');
  }
  if (!Array.isArray(geometry.coordinates) || geometry.coordinates.length === 0) {
    return fail('geometry.coordinates must be a non-empty array');
  }

  const polygons: unknown[] =
    geometry.type === 'Polygon' ? [geometry.coordinates] : (geometry.coordinates as unknown[]);

  const segments: Segment[] = [];
  const zeroAreaRings: string[] = [];
  let vertexCount = 0;
  let ringId = 0;

  polygons.forEach((polygon, polygonIndex) => {
    if (!Array.isArray(polygon) || polygon.length === 0) {
      errors.push(`polygon ${polygonIndex}: must contain at least an exterior ring`);
      return;
    }
    (polygon as unknown[]).forEach((ring, ringIndexInPolygon) => {
      const label = `polygon ${polygonIndex}, ${ringIndexInPolygon === 0 ? 'exterior ring' : `hole ${ringIndexInPolygon}`}`;
      if (!Array.isArray(ring) || ring.length < 4) {
        errors.push(`${label}: a ring needs at least 4 positions (first equals last)`);
        return;
      }
      const positions = ring as unknown[];
      if (!positions.every(isValidPosition)) {
        errors.push(`${label}: every position must be [longitude, latitude] within valid ranges`);
        return;
      }
      const typedRing = positions;
      if (!typedRing.every(isWithinNepalBounds)) {
        errors.push(`${label}: contains positions outside Nepal`);
      }
      const first = typedRing[0] as Position;
      const last = typedRing[typedRing.length - 1] as Position;
      if (first[0] !== last[0] || first[1] !== last[1]) {
        errors.push(`${label}: ring is not closed (first and last position must be identical)`);
        return;
      }
      for (let i = 1; i < typedRing.length; i++) {
        const prev = typedRing[i - 1] as Position;
        const cur = typedRing[i] as Position;
        if (prev[0] === cur[0] && prev[1] === cur[1]) {
          errors.push(`${label}: repeated consecutive position at index ${i}`);
          return;
        }
      }
      // Reported only if no self-intersection is found: a symmetric "bow-tie" also sums to
      // zero area, and "self-intersection" is the message that helps the person drawing it.
      if (signedPlanarArea(typedRing) === 0) zeroAreaRings.push(label);

      vertexCount += typedRing.length - 1;
      const segmentCount = typedRing.length - 1;
      for (let i = 0; i < segmentCount; i++) {
        segments.push({
          a: typedRing[i] as Position,
          b: typedRing[i + 1] as Position,
          ring: ringId,
          index: i,
          ringSegmentCount: segmentCount,
        });
      }
      ringId += 1;
    });
  });

  if (vertexCount > MAX_ZONE_VERTICES) {
    errors.push(`geometry has ${vertexCount} vertices; the maximum is ${MAX_ZONE_VERTICES}`);
  }
  if (errors.length > 0) return { valid: false, errors, vertexCount };

  // Self-intersection / crossing check across every pair of segments.
  outer: for (let i = 0; i < segments.length; i++) {
    const s1 = segments[i] as Segment;
    for (let j = i + 1; j < segments.length; j++) {
      const s2 = segments[j] as Segment;
      if (s1.ring === s2.ring) {
        const adjacent =
          s2.index === s1.index + 1 || (s1.index === 0 && s2.index === s1.ringSegmentCount - 1);
        if (adjacent) continue;
      }
      if (segmentsIntersect(s1.a, s1.b, s2.a, s2.b)) {
        errors.push(
          s1.ring === s2.ring
            ? 'a ring crosses or touches itself (self-intersection)'
            : 'rings cross or touch each other',
        );
        break outer;
      }
    }
  }

  if (errors.length === 0) {
    for (const label of zeroAreaRings) errors.push(`${label}: ring has zero area`);
  }

  // Each hole must lie inside its exterior ring.
  if (errors.length === 0) {
    polygons.forEach((polygon, polygonIndex) => {
      const rings = polygon as Ring[];
      const exterior = rings[0] as Ring;
      rings.slice(1).forEach((hole, holeIndex) => {
        if (!pointInRing(hole[0] as Position, exterior)) {
          errors.push(
            `polygon ${polygonIndex}, hole ${holeIndex + 1}: is not inside the exterior ring`,
          );
        }
      });
    });
  }

  return { valid: errors.length === 0, errors, vertexCount };
}

/**
 * Re-orders rings to the RFC 7946 convention (exterior counter-clockwise, holes clockwise)
 * and returns a new geometry. Input must already be structurally valid.
 */
export function normalizeWinding(geometry: PolygonalGeometry): PolygonalGeometry {
  const fixPolygon = (polygon: PolygonCoordinates): PolygonCoordinates =>
    polygon.map((ring, index) => {
      const counterClockwise = signedPlanarArea(ring) > 0;
      const wantCounterClockwise = index === 0;
      return counterClockwise === wantCounterClockwise
        ? ring.map((p) => [...p] as Position)
        : [...ring].reverse().map((p) => [...p] as Position);
    });

  return geometry.type === 'Polygon'
    ? { type: 'Polygon', coordinates: fixPolygon(geometry.coordinates as PolygonCoordinates) }
    : {
        type: 'MultiPolygon',
        coordinates: (geometry.coordinates as MultiPolygonCoordinates).map(fixPolygon),
      };
}

/** Spherical ring area in km² (Chamberlain–Duquette); adequate at Nepal scale. */
function ringAreaKm2(ring: Ring): number {
  const toRad = Math.PI / 180;
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [lng1, lat1] = ring[i] as Position;
    const [lng2, lat2] = ring[i + 1] as Position;
    sum += (lng2 - lng1) * toRad * (2 + Math.sin(lat1 * toRad) + Math.sin(lat2 * toRad));
  }
  return Math.abs((sum * EARTH_RADIUS_KM * EARTH_RADIUS_KM) / 2);
}

export function geodesicAreaKm2(geometry: PolygonalGeometry): number {
  return asPolygons(geometry).reduce((total, polygon) => {
    const [exterior, ...holes] = polygon as [Ring, ...Ring[]];
    return total + ringAreaKm2(exterior) - holes.reduce((sum, hole) => sum + ringAreaKm2(hole), 0);
  }, 0);
}

/** Longest edge, in degrees, left in a geometry used to QUERY who is inside a zone. */
export const QUERY_MAX_SEGMENT_DEG = 0.01;

/**
 * Splits long edges so that MongoDB's GEODESIC edges coincide with the STRAIGHT edges an
 * official drew on the map.
 *
 * Why it matters: MongoDB's 2dsphere `$geoWithin` joins two vertices by the great-circle arc,
 * not the straight lat/lng line shown on the dashboard map and used by the phone's local check.
 * In the northern hemisphere an east-west edge bulges toward the pole: for a 2° (~200 km) wide
 * zone at 28°N the arc runs ~400 m north of the drawn line. So without this, people up to
 * ~400 m INSIDE a drawn southern boundary would not be alerted, while people outside a northern
 * boundary would be. The bulge grows with the square of the edge length, so with edges of
 * ≤ 0.01° (~1 km) it is about a centimetre.
 *
 * Interpolation is linear in longitude/latitude (what the map and the app draw). The stored
 * zone is untouched; only the query geometry is densified. The result stays bounded: an edge
 * is split into at most `maxPieces` parts.
 */
export function densifyForQuery(
  geometry: PolygonalGeometry,
  maxSegmentDeg: number = QUERY_MAX_SEGMENT_DEG,
  maxPieces = 1000,
): PolygonalGeometry {
  const densifyRing = (ring: Ring): Ring => {
    const out: Ring = [];
    for (let i = 0; i < ring.length - 1; i++) {
      const [lng1, lat1] = ring[i] as Position;
      const [lng2, lat2] = ring[i + 1] as Position;
      const length = Math.max(Math.abs(lng2 - lng1), Math.abs(lat2 - lat1));
      const pieces = Math.min(maxPieces, Math.max(1, Math.ceil(length / maxSegmentDeg - 1e-9)));
      for (let k = 0; k < pieces; k++) {
        const t = k / pieces;
        out.push([lng1 + (lng2 - lng1) * t, lat1 + (lat2 - lat1) * t]);
      }
    }
    out.push([...(ring[ring.length - 1] as Position)] as Position);
    return out;
  };
  const densifyPolygon = (polygon: PolygonCoordinates): PolygonCoordinates =>
    polygon.map(densifyRing);
  return geometry.type === 'Polygon'
    ? { type: 'Polygon', coordinates: densifyPolygon(geometry.coordinates as PolygonCoordinates) }
    : {
        type: 'MultiPolygon',
        coordinates: (geometry.coordinates as MultiPolygonCoordinates).map(densifyPolygon),
      };
}

/**
 * Is the point inside the zone AS DRAWN (straight edges in longitude/latitude)? Points on an
 * edge or vertex count as inside (over-warning beats a gap); holes are excluded, except their
 * edges. Pure planar test: the same rule the map and the phone use.
 */
export function containsPoint(geometry: PolygonalGeometry, point: Position): boolean {
  const [x, y] = point;
  const onSegment = ([x1, y1]: Position, [x2, y2]: Position): boolean => {
    const cross = (x - x1) * (y2 - y1) - (y - y1) * (x2 - x1);
    const scale = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1), 1e-12);
    if (Math.abs(cross) > 1e-12 * scale) return false;
    return x >= Math.min(x1, x2) && x <= Math.max(x1, x2) && y >= Math.min(y1, y2) && y <= Math.max(y1, y2);
  };
  /** 1 = strictly inside, 0 = on the boundary, -1 = outside. */
  const ringPosition = (ring: Ring): 1 | 0 | -1 => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i] as Position;
      const b = ring[j] as Position;
      if (onSegment(a, b)) return 0;
      if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside ? 1 : -1;
  };
  return asPolygons(geometry).some((polygon) => {
    const [exterior, ...holes] = polygon as [Ring, ...Ring[]];
    if (ringPosition(exterior) === -1) return false;
    return holes.every((hole) => ringPosition(hole) !== 1);
  });
}

/** How far (degrees) a stored polygon's geodesic edge can stray from the drawn edge in Nepal. */
export const GEODESIC_SEARCH_MARGIN_DEG = 0.1;
