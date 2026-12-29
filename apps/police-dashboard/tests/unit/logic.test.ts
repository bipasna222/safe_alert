import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CaseAssignment, Me, Officer } from '../../src/api/types';
import { distanceMeters, estimateArrival, formatAge, formatDistance, formatDuration, type LngLat } from '../../src/lib/geo';
import { fetchRoute, straightLine } from '../../src/lib/routing';
import { HEARTBEAT_MS, MIN_INTERVAL_MS, shouldSend } from '../../src/lib/useLocationSharing';
import { dispatchActions, fieldActions, STAGE_OF, STAGES, STATUS_GROUPS } from '../../src/lib/workflow';
import { rankOfficers } from '../../src/pages/CaseDetailPage';
import { newStaffProblems } from '../../src/pages/StaffPage';

const all = (p: string) => p !== 'nothing';
const dispatcher = (p: string) => ['police_case:triage', 'police_case:assign', 'police_case:close'].includes(p);
const officerOnly = (p: string) => p === 'police_case:field_update';

describe('workflow mapping', () => {
  it('maps every status onto the six requested stages (or rejected/escalated)', () => {
    expect(STAGES).toEqual(['Pending', 'Under verification', 'Verified', 'Assigned', 'In progress', 'Completed']);
    expect(STAGE_OF).toMatchObject({ new: 'Pending', under_verification: 'Under verification', triaged: 'Verified', assigned: 'Assigned', acknowledged: 'Assigned', en_route: 'In progress', on_scene: 'In progress', closed: 'Completed', rejected: 'Rejected' });
    const grouped = STATUS_GROUPS.flatMap((g) => g.statuses).sort();
    expect(grouped).toEqual(Object.keys(STAGE_OF).sort()); // every status is filterable exactly once
  });

  it('offers verification before assignment, except for SOS', () => {
    expect(dispatchActions({ status: 'new', isSos: false }, dispatcher)).toEqual(['start-verification', 'verify', 'reject']);
    expect(dispatchActions({ status: 'under_verification', isSos: false }, dispatcher)).toEqual(['verify', 'reject']);
    expect(dispatchActions({ status: 'triaged', isSos: false }, dispatcher)).toEqual(['assign', 'reject', 'reprioritise']);
    expect(dispatchActions({ status: 'new', isSos: true }, dispatcher)).toContain('assign');
    expect(dispatchActions({ status: 'en_route', isSos: false }, dispatcher)).toEqual(['reassign', 'support', 'reprioritise']);
    expect(dispatchActions({ status: 'resolved', isSos: false }, dispatcher)).toEqual(['complete', 'reprioritise']);
    expect(dispatchActions({ status: 'closed', isSos: false }, all)).toEqual([]);
    expect(dispatchActions({ status: 'new', isSos: false }, officerOnly)).toEqual([]);
  });

  it('gives the field actions only to the assigned officer, in order', () => {
    const me: Pick<Me, 'id' | 'permissions'> = { id: 'o1', permissions: ['police_case:field_update'] };
    const a = (over: Partial<CaseAssignment>): CaseAssignment => ({ id: 'a', officerId: 'o1', role: 'primary', status: 'assigned', assignedAt: '', ...over });
    expect(fieldActions({ status: 'assigned', assignments: [a({})] }, me)).toEqual(['acknowledge', 'decline']);
    expect(fieldActions({ status: 'acknowledged', assignments: [a({ status: 'acknowledged' })] }, me)).toEqual(['en_route', 'on_scene']);
    expect(fieldActions({ status: 'en_route', assignments: [a({ status: 'acknowledged' })] }, me)).toEqual(['on_scene']);
    expect(fieldActions({ status: 'on_scene', assignments: [a({ status: 'acknowledged' })] }, me)).toEqual(['resolve']);
    expect(fieldActions({ status: 'on_scene', assignments: [a({ status: 'acknowledged', role: 'support' })] }, me)).toEqual([]);
    expect(fieldActions({ status: 'on_scene', assignments: [a({ status: 'acknowledged', officerId: 'other' })] }, me)).toEqual([]);
    expect(fieldActions({ status: 'assigned', assignments: [a({})] }, { id: 'o1', permissions: [] })).toEqual([]);
  });
});

describe('distance and arrival estimates', () => {
  const thamel: LngLat = [85.3096, 27.7154];
  const patan: LngLat = [85.3249, 27.6727];
  it('measures great-circle distance', () => {
    expect(distanceMeters(thamel, thamel)).toBe(0);
    expect(distanceMeters(thamel, patan)).toBeGreaterThan(4_800);
    expect(distanceMeters(thamel, patan)).toBeLessThan(5_000);
  });
  it('estimates road distance and time from straight-line distance', () => {
    const { roadMeters, seconds } = estimateArrival(10_000);
    expect(roadMeters).toBe(13_500);
    expect(seconds).toBe(1620); // 13.5 km at 30 km/h
  });
  it('formats for humans', () => {
    expect(formatDistance(842)).toBe('840 m');
    expect(formatDistance(4_870)).toBe('4.9 km');
    expect(formatDistance(23_400)).toBe('23 km');
    expect(formatDuration(30)).toBe('< 1 min');
    expect(formatDuration(1620)).toBe('27 min');
    expect(formatDuration(5400)).toBe('1 h 30 min');
    expect(formatAge(undefined)).toBe('no position');
    expect(formatAge(42)).toBe('42 s ago');
    expect(formatAge(400)).toBe('6 min ago');
  });
});

describe('routing', () => {
  afterEach(() => vi.unstubAllGlobals());
  const from: LngLat = [85.3, 27.7];
  const to: LngLat = [85.32, 27.71];

  it('falls back to a labelled straight-line estimate without a routing server', async () => {
    const r = await fetchRoute(from, to, undefined, undefined);
    expect(r.source).toBe('estimate');
    expect(r.path).toEqual([[27.7, 85.3], [27.71, 85.32]]);
    expect(r).toEqual(straightLine(from, to));
  });

  it('uses the OSRM road route when configured, and falls back if it fails', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ code: 'Ok', routes: [{ distance: 3100, duration: 420, geometry: { coordinates: [from, [85.31, 27.705], to] } }] })));
    vi.stubGlobal('fetch', fetchMock);
    const r = await fetchRoute(from, to, undefined, 'https://osrm.example.gov.np');
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe('https://osrm.example.gov.np/route/v1/driving/85.3,27.7;85.32,27.71?overview=simplified&geometries=geojson');
    expect(r).toMatchObject({ source: 'road', meters: 3100, seconds: 420 });
    expect(r.path[1]).toEqual([27.705, 85.31]);

    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('network'); }));
    expect((await fetchRoute(from, to, undefined, 'https://osrm.example.gov.np')).source).toBe('estimate');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 'NoRoute', routes: [] }))));
    expect((await fetchRoute(from, to, undefined, 'https://osrm.example.gov.np')).source).toBe('estimate');
  });
});

describe('location sharing throttle', () => {
  const p: LngLat = [85.3, 27.7];
  const moved: LngLat = [85.3005, 27.7]; // ~50 m east
  it('sends the first fix, then only on real movement or the heartbeat', () => {
    expect(shouldSend(null, 0, p)).toBe(true);
    const last = { at: 0, point: p };
    expect(shouldSend(last, MIN_INTERVAL_MS - 1, moved)).toBe(false); // too soon
    expect(shouldSend(last, MIN_INTERVAL_MS, p)).toBe(false); // did not move
    expect(shouldSend(last, MIN_INTERVAL_MS, moved)).toBe(true);
    expect(shouldSend(last, HEARTBEAT_MS, p)).toBe(true); // keep fresh while still
  });
});

describe('officer ranking for assignment', () => {
  const officer = (id: string, available: boolean, at?: LngLat): Officer => ({ id, displayName: id, badgeNumber: id, stationIds: [], dutyStatus: 'on_duty', activeAssignments: available ? 0 : 1, available, ...(at ? { lastLocation: { type: 'Point', coordinates: at } } : {}) });
  it('puts available officers first, nearest first, and those without a position last', () => {
    const incident: LngLat = [85.3, 27.7];
    const ranked = rankOfficers([officer('busy-near', false, [85.3001, 27.7]), officer('free-far', true, [85.4, 27.7]), officer('free-unknown', true), officer('free-near', true, [85.301, 27.7])], incident);
    expect(ranked.map((r) => r.o.id)).toEqual(['free-near', 'free-far', 'free-unknown', 'busy-near']);
    expect(ranked[2]?.meters).toBeUndefined();
  });
});

describe('new staff form', () => {
  it('lists what is missing', () => {
    expect(newStaffProblems({ role: 'police_officer', email: 'x', displayName: '', police: { stationIds: [], badgeNumber: '' } })).toHaveLength(4);
    expect(newStaffProblems({ role: 'dispatcher', email: 'ram@police.gov.np', displayName: 'Ram Thapa', police: { stationIds: ['s1'], badgeNumber: 'NP-1' } })).toEqual([]);
  });
});

