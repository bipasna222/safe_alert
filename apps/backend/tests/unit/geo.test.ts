import { describe, expect, it } from 'vitest';
import {
  checkPointCoordinates,
  geodesicAreaKm2,
  MAX_ZONE_VERTICES,
  normalizeWinding,
  segmentsIntersect,
  validatePolygonalGeometry,
  type PolygonalGeometry,
  type Position,
} from '../../src/utils/geo.js';
import { square } from '../helpers/factories.js';

describe('checkPointCoordinates', () => {
  it('accepts a point in Kathmandu', () => {
    expect(checkPointCoordinates([85.324, 27.7172])).toBeNull();
  });
  it('catches swapped latitude/longitude', () => {
    expect(checkPointCoordinates([27.7172, 85.324])).toMatch(/outside Nepal|valid ranges/);
  });
  it('rejects null island, NaN, altitude and wrong shapes', () => {
    expect(checkPointCoordinates([0, 0])).toMatch(/outside Nepal/);
    expect(checkPointCoordinates([Number.NaN, 27])).not.toBeNull();
    expect(checkPointCoordinates([85, 27, 1300])).not.toBeNull();
    expect(checkPointCoordinates('85,27')).not.toBeNull();
  });
});

describe('validatePolygonalGeometry', () => {
  it('accepts a simple square', () => {
    expect(validatePolygonalGeometry(square())).toEqual({
      valid: true,
      errors: [],
      vertexCount: 4,
    });
  });

  it('rejects an open ring', () => {
    const geometry = square();
    (geometry.coordinates as Position[][])[0]!.pop();
    const result = validatePolygonalGeometry(geometry);
    expect(result.valid).toBe(false);
    expect(result.errors.join()).toMatch(/not closed|at least 4/);
  });

  it('rejects a self-intersecting "bow-tie"', () => {
    const bowTie: PolygonalGeometry = {
      type: 'Polygon',
      coordinates: [
        [
          [85.3, 27.7],
          [85.34, 27.74],
          [85.34, 27.7],
          [85.3, 27.74],
          [85.3, 27.7],
        ],
      ],
    };
    const result = validatePolygonalGeometry(bowTie);
    expect(result.valid).toBe(false);
    expect(result.errors.join()).toMatch(/self-intersection/);
  });

  it('rejects a degenerate (collinear, zero-area) ring', () => {
    const line: PolygonalGeometry = {
      type: 'Polygon',
      coordinates: [
        [
          [85.3, 27.7],
          [85.32, 27.7],
          [85.34, 27.7],
          [85.3, 27.7],
        ],
      ],
    };
    expect(validatePolygonalGeometry(line).errors.join()).toMatch(/zero area/);
  });

  it('rejects polygons outside Nepal', () => {
    expect(validatePolygonalGeometry(square(77.2, 28.6)).errors.join()).toMatch(/outside Nepal/); // Delhi
  });

  it('accepts a hole inside the exterior and rejects one outside it', () => {
    const outer = square(85.32, 27.7, 0.05).coordinates[0] as Position[];
    const innerHole = [...(square(85.32, 27.7, 0.01).coordinates[0] as Position[])].reverse();
    expect(
      validatePolygonalGeometry({ type: 'Polygon', coordinates: [outer, innerHole] }).valid,
    ).toBe(true);

    const farHole = square(85.6, 27.9, 0.01).coordinates[0] as Position[];
    const result = validatePolygonalGeometry({ type: 'Polygon', coordinates: [outer, farHole] });
    expect(result.errors.join()).toMatch(/not inside the exterior/);
  });

  it('accepts a MultiPolygon of disjoint parts and rejects overlapping parts', () => {
    const a = square(85.32, 27.7, 0.01).coordinates as Position[][];
    const b = square(85.4, 27.7, 0.01).coordinates as Position[][];
    expect(validatePolygonalGeometry({ type: 'MultiPolygon', coordinates: [a, b] }).valid).toBe(
      true,
    );
    const overlapping = square(85.325, 27.7, 0.01).coordinates as Position[][];
    expect(
      validatePolygonalGeometry({ type: 'MultiPolygon', coordinates: [a, overlapping] }).valid,
    ).toBe(false);
  });

  it('enforces the vertex cap', () => {
    const n = MAX_ZONE_VERTICES + 10;
    const ring: Position[] = Array.from({ length: n }, (_, i) => {
      const angle = (2 * Math.PI * i) / n;
      return [85.32 + 0.05 * Math.cos(angle), 27.7 + 0.05 * Math.sin(angle)];
    });
    ring.push(ring[0]!);
    expect(
      validatePolygonalGeometry({ type: 'Polygon', coordinates: [ring] }).errors.join(),
    ).toMatch(/maximum/);
  });

  it('rejects non-polygon input', () => {
    expect(validatePolygonalGeometry({ type: 'Point', coordinates: [85, 27] }).valid).toBe(false);
    expect(validatePolygonalGeometry(null).valid).toBe(false);
  });
});

describe('segmentsIntersect', () => {
  it('detects crossing and touching segments, ignores disjoint ones', () => {
    expect(segmentsIntersect([0, 0], [2, 2], [0, 2], [2, 0])).toBe(true);
    expect(segmentsIntersect([0, 0], [2, 0], [2, 0], [3, 1])).toBe(true);
    expect(segmentsIntersect([0, 0], [1, 0], [2, 0], [3, 0])).toBe(false);
  });
});

describe('geodesicAreaKm2', () => {
  it('computes a plausible area for a 0.04° square at 27.7°N (≈ 4.44 km × 3.93 km)', () => {
    const area = geodesicAreaKm2(square(85.32, 27.7, 0.02));
    expect(area).toBeGreaterThan(17);
    expect(area).toBeLessThan(18);
  });

  it('subtracts holes', () => {
    const outer = square(85.32, 27.7, 0.05).coordinates[0] as Position[];
    const hole = square(85.32, 27.7, 0.01).coordinates[0] as Position[];
    const withHole = geodesicAreaKm2({ type: 'Polygon', coordinates: [outer, hole] });
    const without = geodesicAreaKm2({ type: 'Polygon', coordinates: [outer] });
    expect(withHole).toBeLessThan(without);
  });
});

describe('normalizeWinding', () => {
  it('makes the exterior counter-clockwise and holes clockwise', () => {
    const clockwiseOuter = [...(square(85.32, 27.7, 0.05).coordinates[0] as Position[])].reverse();
    const counterClockwiseHole = square(85.32, 27.7, 0.01).coordinates[0] as Position[];
    const fixed = normalizeWinding({
      type: 'Polygon',
      coordinates: [clockwiseOuter, counterClockwiseHole],
    });
    const [outer, hole] = fixed.coordinates as Position[][];
    expect(outer).toEqual(square(85.32, 27.7, 0.05).coordinates[0]);
    expect(hole).toEqual([...counterClockwiseHole].reverse());
  });
});
