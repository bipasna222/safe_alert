import { describe, expect, it } from 'vitest';
import { fromGeometry, ringAreaKm2, selfIntersects, toGeometry, validatePolygons, type LngLat } from '../../src/lib/geo';
import { editorReducer, initialEditorState, type EditorState } from '../../src/lib/polygonEditor';

const square: LngLat[] = [[85.3, 27.68], [85.34, 27.68], [85.34, 27.72], [85.3, 27.72]];
const bowtie: LngLat[] = [[85.3, 27.68], [85.34, 27.72], [85.34, 27.68], [85.3, 27.72]];

describe('geometry validation', () => {
  it('accepts a simple square inside Nepal and computes its area', () => {
    expect(validatePolygons([square])).toEqual([]);
    expect(ringAreaKm2(square)).toBeGreaterThan(17);
    expect(ringAreaKm2(square)).toBeLessThan(18.5);
  });

  it('requires at least one polygon (nothing is ever inferred)', () => {
    expect(validatePolygons([])[0]?.message).toMatch(/Draw at least one polygon/);
  });

  it('rejects self-intersections, too few points, points outside Nepal and zero area', () => {
    expect(selfIntersects(bowtie)).toBe(true);
    expect(validatePolygons([bowtie])[0]?.message).toMatch(/crosses itself/);
    expect(validatePolygons([square.slice(0, 2)])[0]?.message).toMatch(/at least 3 points/);
    expect(validatePolygons([[[77, 20], [77.1, 20], [77.1, 20.1]]])[0]?.message).toMatch(/outside Nepal/);
    expect(validatePolygons([[[85.3, 27.7], [85.31, 27.7], [85.32, 27.7]]])[0]?.message).toMatch(/no area/);
  });

  it('round-trips Polygon and MultiPolygon GeoJSON, closing rings', () => {
    const one = toGeometry([square]);
    expect(one.type).toBe('Polygon');
    expect((one.coordinates[0] as LngLat[]).at(-1)).toEqual(square[0]);
    expect(fromGeometry(one)).toEqual([square]);
    const two = toGeometry([square, square.map(([x, y]) => [x + 0.1, y] as LngLat)]);
    expect(two.type).toBe('MultiPolygon');
    expect(fromGeometry(two)).toHaveLength(2);
  });

  it('refuses to edit shapes with holes', () => {
    const ring = [...square, square[0] as LngLat];
    expect(fromGeometry({ type: 'Polygon', coordinates: [ring, ring] })).toBeNull();
  });
});

describe('polygon editor', () => {
  const draw = (points: LngLat[]): EditorState => points.reduce((s, point) => editorReducer(s, { type: 'addVertex', point }), editorReducer(initialEditorState(), { type: 'startPolygon' }));

  it('only adds points while drawing, and only finishes with 3+ points', () => {
    expect(editorReducer(initialEditorState(), { type: 'addVertex', point: [85, 27] }).polygons).toEqual([]);
    const two = draw(square.slice(0, 2));
    expect(editorReducer(two, { type: 'finish' }).drawing).toBe(0);
    const done = editorReducer(draw(square), { type: 'finish' });
    expect(done.drawing).toBeNull();
    expect(done.polygons).toEqual([square]);
  });

  it('moves and removes vertices, keeping finished polygons at 3+ points, with undo', () => {
    let s = editorReducer(draw(square), { type: 'finish' });
    s = editorReducer(s, { type: 'moveVertex', polygon: 0, index: 0, point: [85.29, 27.67] });
    expect(s.polygons[0]?.[0]).toEqual([85.29, 27.67]);
    s = editorReducer(s, { type: 'removeVertex', polygon: 0, index: 3 });
    expect(s.polygons[0]).toHaveLength(3);
    expect(editorReducer(s, { type: 'removeVertex', polygon: 0, index: 0 }).polygons[0]).toHaveLength(3);
    s = editorReducer(s, { type: 'undo' });
    expect(s.polygons[0]).toHaveLength(4);
  });

  it('discards an unfinished polygon with too few points when starting another', () => {
    const s = editorReducer(draw(square.slice(0, 2)), { type: 'startPolygon' });
    expect(s.polygons).toEqual([[]]);
    expect(s.drawing).toBe(0);
  });
});
