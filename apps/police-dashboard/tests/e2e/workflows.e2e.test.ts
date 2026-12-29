/**
 * End-to-end: the dashboard's OWN API client (src/api/endpoints.ts) and workflow/geo logic
 * against the REAL backend application and an in-memory MongoDB. Proves the client and server
 * agree on every path, body and response shape the police dashboard uses, and that the rules the
 * UI relies on (verification before assignment, station scope, tracking policy, audit) hold.
 */
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createHarness, PASSWORD, type TestUser } from '../../../backend/tests/helpers/harness';
import { useTestDatabase } from '../../../backend/tests/helpers/testDatabase';
import type { Me } from '../../src/api/types';
import { distanceMeters, type LngLat } from '../../src/lib/geo';
import { dispatchActions, fieldActions, STAGE_OF } from '../../src/lib/workflow';

useTestDatabase();
const h = createHarness();

let server: Server;
let client: typeof import('../../src/api/endpoints');
let http: typeof import('../../src/api/client');

/** Node's fetch has no cookie jar; this one stands in for the browser so the cookie session restore runs for real. */
const jar = new Map<string, string>();
const realFetch = globalThis.fetch;
function browserLikeFetch(input: RequestInfo | URL, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (init.credentials === 'include' && jar.size) headers.set('Cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '));
  return realFetch(input, { ...init, headers }).then((res) => {
    for (const line of res.headers.getSetCookie()) {
      const [pair = '', ...attrs] = line.split(';');
      const [name = '', value = ''] = pair.split('=');
      if (attrs.some((a) => /max-age=0|expires=thu, 01 jan 1970/i.test(a.trim())) || value === '') jar.delete(name.trim());
      else jar.set(name.trim(), value);
    }
    return res;
  });
}

beforeAll(async () => {
  server = h.app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  vi.stubEnv('VITE_API_URL', `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`);
  vi.stubGlobal('fetch', browserLikeFetch);
  client = await import('../../src/api/endpoints');
  http = await import('../../src/api/client');
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const signIn = async (user: TestUser): Promise<Me> => (await client.auth.login(user.identifier, PASSWORD)).user;
const refusal = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof http.ApiError) return error;
    throw error;
  }
  throw new Error('expected the API to refuse');
};
const can = (who: Me) => (p: string) => who.permissions.includes(p);

const thamel: LngLat = [85.3096, 27.7154];
const report = async (citizen: TestUser, description: string, at: LngLat = thamel) => {
  const res = await h.as(citizen).post('/reports/police', { category: 'theft', description, location: { longitude: at[0], latitude: at[1], accuracyMeters: 10, source: 'gps' } });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data.id as string;
};

describe('police dashboard workflows against the real API', () => {
  it('runs Pending → Under verification → Verified → Assigned → In progress → Completed, with tracking and audit', async () => {
    const station = await h.defaultStation();
    const citizen = await h.signUp('citizen');
    const dispatcherUser = await h.signUp('dispatcher', { displayName: 'Dipa Dispatcher', stationIds: [station._id] });
    const adminUser = await h.signUp('police_admin', { displayName: 'Prakash Admin', stationIds: [station._id] });
    const officerUser = await h.signUp('police_officer', { displayName: 'Hari Karki', stationIds: [station._id] });

    const caseId = await report(citizen, 'Motorbike stolen outside the market.');
    const rejectId = await report(citizen, 'Someone looked at me strangely.');

    // ── Dispatcher: verification ──
    const dispatcher = await signIn(dispatcherUser);
    expect(dispatcher.permissions).toEqual(expect.arrayContaining(['police_dashboard:read', 'officer:track']));
    let stats = await client.stats.get();
    expect(stats.cases).toMatchObject({ total: 2, pending: 2, verified: 0 });

    let c = await client.cases.get(caseId);
    expect(STAGE_OF[c.status]).toBe('Pending');
    expect(dispatchActions(c, can(dispatcher))).toEqual(['start-verification', 'verify', 'reject']);
    expect((await refusal(client.cases.assign(caseId, officerUser.id))).code).toBe('VERIFY_FIRST');

    c = await client.cases.startVerification(caseId);
    expect(STAGE_OF[c.status]).toBe('Under verification');
    c = await client.cases.verify(caseId, { priority: 'high', note: 'Called the reporter; details confirmed.' });
    expect(c).toMatchObject({ status: 'triaged', priority: 'high' });
    expect(STAGE_OF[c.status]).toBe('Verified');
    expect(c.timeline?.find((t) => t.note?.includes('Called the reporter; details confirmed.'))?.visibility).toBe('internal');

    // Rejection needs a reason, which the reporter sees.
    expect((await refusal(client.cases.reject(rejectId, 'no'))).status).toBe(400);
    expect((await client.cases.reject(rejectId, 'Not a police matter; please contact the ward office.')).status).toBe('rejected');
    const citizenView = await h.as(citizen).get(`/reports/police/${rejectId}`);
    expect(JSON.stringify(citizenView.body.data)).toContain('Not a police matter');

    await client.cases.note(caseId, 'CCTV requested from the bank opposite.');

    // ── Officer: goes on duty and shares a position ──
    const officer = await signIn(officerUser);
    expect((await client.officers.myDuty()).dutyStatus).toBe('off_duty');
    await client.officers.setDuty('on_duty');
    const startPos: LngLat = [85.3249, 27.6727]; // Patan, ~5 km away
    const shared = await client.officers.setDuty('on_duty', { longitude: startPos[0], latitude: startPos[1], accuracyMeters: 8 });
    expect(shared.dutyStatus).toBe('on_duty');
    expect((await client.officers.myDuty()).lastLocation?.coordinates).toEqual(startPos);
    expect((await refusal(client.stats.get())).status).toBe(403); // officers have no dashboard statistics
    expect((await refusal(client.cases.get(caseId))).status).toBe(404); // nor cases they are not assigned to

    // ── Dispatcher: assignment, with availability + distance ──
    await signIn(dispatcherUser);
    const onDuty = await client.officers.list({ dutyStatus: 'on_duty' });
    const candidate = onDuty.items.find((o) => o.id === officerUser.id);
    expect(candidate).toMatchObject({ available: true, activeAssignments: 0 });
    expect(Math.round(distanceMeters(candidate?.lastLocation?.coordinates as LngLat, c.incidentLocation.coordinates as LngLat) / 100)).toBe(50); // ≈ 5.0 km
    expect((await refusal(client.cases.tracking(caseId))).code).toBe('TRACKING_NOT_ACTIVE'); // not before assignment

    c = await client.cases.assign(caseId, officerUser.id);
    expect(STAGE_OF[c.status]).toBe('Assigned');
    expect((await client.officers.list({ available: 'true' })).items.map((o) => o.id)).not.toContain(officerUser.id);

    let tracking = await client.cases.tracking(caseId);
    expect(tracking.officers).toHaveLength(1);
    expect(tracking.officers[0]).toMatchObject({ officerId: officerUser.id, role: 'primary', stale: false, location: { coordinates: startPos } });
    expect(tracking.policy).toMatch(/active assignment/);

    // ── Officer: acknowledges, moves, reports progress, resolves ──
    await signIn(officerUser);
    const mine = await client.cases.mine();
    expect(mine.items.map((m) => m.case.id)).toEqual([caseId]);
    c = await client.cases.get(caseId);
    expect(fieldActions(c, officer)).toEqual(['acknowledge', 'decline']);
    c = await client.cases.acknowledge(caseId);
    expect(fieldActions(c, officer)).toEqual(['en_route', 'on_scene']);
    c = await client.cases.progress(caseId, 'en_route');
    expect(STAGE_OF[c.status]).toBe('In progress');
    expect((await refusal(client.officers.setDuty('off_duty'))).code).toBe('HAS_ACTIVE_ASSIGNMENTS');
    const nearer: LngLat = [85.3106, 27.7154];
    await client.officers.setDuty('on_duty', { longitude: nearer[0], latitude: nearer[1], accuracyMeters: 6 });

    await signIn(dispatcherUser);
    tracking = await client.cases.tracking(caseId);
    expect(tracking.officers[0]?.location?.coordinates).toEqual(nearer); // live position follows the officer
    expect(Math.round(distanceMeters(nearer, tracking.incidentLocation.coordinates as LngLat))).toBeLessThan(150);

    await signIn(officerUser);
    await client.cases.progress(caseId, 'on_scene', 'Owner found at the market gate.');
    c = await client.cases.resolve(caseId, 'resolved_on_scene', 'Bike recovered two streets away; returned to the owner.');
    expect(c.status).toBe('resolved');

    // ── Dispatcher: reviews the resolution summary and completes ──
    await signIn(dispatcherUser);
    expect((await refusal(client.cases.tracking(caseId))).code).toBe('TRACKING_NOT_ACTIVE'); // tracking ends with the work
    c = await client.cases.get(caseId);
    expect(c.outcomeCode).toBe('resolved_on_scene');
    expect(c.timeline?.some((t) => t.note === 'Bike recovered two streets away; returned to the owner.')).toBe(true);
    expect(dispatchActions(c, can(dispatcher))).toContain('complete');
    c = await client.cases.complete(caseId, 'Reviewed.');
    expect(STAGE_OF[c.status]).toBe('Completed');
    stats = await client.stats.get();
    expect(stats.cases).toMatchObject({ total: 2, completed: 1, rejected: 1, pending: 0 });

    const history = await client.officers.history(officerUser.id);
    expect(history.items[0]).toMatchObject({ role: 'primary', status: 'completed', case: { id: caseId, status: 'closed' } });

    // ── Admin: audit trail of assignments and status changes ──
    await signIn(adminUser);
    const audit = await client.audit.list({ targetId: caseId });
    const actions = audit.items.map((e) => e.action);
    for (const action of ['case.start_verification', 'case.triage', 'case.assign', 'case.acknowledge', 'case.field_status', 'case.resolve', 'case.close', 'case.track_officers']) {
      expect(actions, action).toContain(action);
    }
    expect(audit.items.find((e) => e.action === 'case.resolve')?.actor?.role).toBe('police_officer');
  });

  it('lets a police admin manage officer accounts; new officers must set a password', async () => {
    const station = await h.defaultStation();
    const adminUser = await h.signUp('police_admin', { stationIds: [station._id] });
    await signIn(adminUser);
    const { staff, temporaryPassword } = await client.staff.create({ role: 'police_officer', email: 'sita.rai@police.test', displayName: 'Sita Rai', police: { stationIds: [String(station._id)], badgeNumber: 'NP-30001', rank: 'Constable' } });
    expect(staff).toMatchObject({ role: 'police_officer', mustChangePassword: true, police: { badgeNumber: 'NP-30001' } });
    expect((await client.staff.list({ role: 'police_officer' })).items.map((s) => s.email)).toContain('sita.rai@police.test');
    expect((await client.officers.list()).items.find((o) => o.id === staff.id)).toMatchObject({ dutyStatus: 'off_duty', available: false });

    const login = await client.auth.login('sita.rai@police.test', temporaryPassword);
    expect(login.user.mustChangePassword).toBe(true);
    await client.auth.changePassword(temporaryPassword, 'a-brand-new-long-password');

    await signIn(adminUser);
    await client.staff.setStatus(staff.id, 'disabled', 'Transferred to another district');
    expect((await refusal(client.auth.login('sita.rai@police.test', 'a-brand-new-long-password'))).status).toBe(401);
  });

  it('keeps police information to authorised police staff only', async () => {
    const station = await h.defaultStation();
    const citizen = await h.signUp('citizen');
    const gov = await h.signUp('government_admin');
    const dispatcherUser = await h.signUp('dispatcher', { stationIds: [station._id] });
    const id = await report(citizen, 'Shop window smashed overnight.');

    await client.auth.login(gov.identifier, PASSWORD);
    for (const attempt of [client.stats.get(), client.cases.list(), client.officers.list(), client.cases.tracking(id)]) {
      expect((await refusal(attempt)).status).toBe(403);
    }

    // Session restore uses the HttpOnly cookie, never a token in storage.
    await signIn(dispatcherUser);
    http.setAccessToken(null);
    expect(await http.refreshSession()).toBe(true);
    expect((await client.auth.me()).role).toBe('dispatcher');
    expect(Object.keys(globalThis.localStorage ?? {})).toEqual([]);
    await client.auth.logout();
    expect(await http.refreshSession()).toBe(false);
  });
});
