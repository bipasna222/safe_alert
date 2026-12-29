import { describe, expect, it } from 'vitest';
import { AuditLogModel } from '../../src/modules/audit/auditLog.model.js';
import { PoliceOfficerModel } from '../../src/modules/police/policeOfficer.model.js';
import { PoliceStationModel } from '../../src/modules/police/policeStation.model.js';
import { createHarness, type TestUser } from '../helpers/harness.js';
import { useTestDatabase } from '../helpers/testDatabase.js';

useTestDatabase();
const h = createHarness();

const kathmandu = { longitude: 85.324, latitude: 27.7172, accuracyMeters: 10, source: 'gps' };

async function world() {
  const stationA = await h.defaultStation();
  const stationB = await PoliceStationModel.create({ name: 'Pokhara', code: 'PKR-01', districtCode: 'KAS', location: { type: 'Point', coordinates: [83.98, 28.21] } });
  const citizen = await h.signUp('citizen');
  const dispatcher = await h.signUp('dispatcher', { stationIds: [stationA._id] });
  const admin = await h.signUp('police_admin', { stationIds: [stationA._id] });
  const officer = await h.signUp('police_officer', { stationIds: [stationA._id], dutyStatus: 'on_duty' });
  const spare = await h.signUp('police_officer', { stationIds: [stationA._id], dutyStatus: 'on_duty' });
  const offDuty = await h.signUp('police_officer', { stationIds: [stationA._id], dutyStatus: 'off_duty' });
  const dispatcherB = await h.signUp('dispatcher', { stationIds: [stationB._id] });
  return { stationA, stationB, citizen, dispatcher, admin, officer, spare, offDuty, dispatcherB };
}
type World = Awaited<ReturnType<typeof world>>;

const report = async (citizen: TestUser, overrides: Record<string, unknown> = {}) => {
  const res = await h.as(citizen).post('/reports/police', { category: 'theft', description: 'Motorbike stolen outside the market.', location: kathmandu, ...overrides });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data.id as string;
};
const post = (user: TestUser, path: string, body: object = {}) => h.as(user).post(`/police/cases/${path}`, body);

describe('verification step: Pending → Under verification → Verified', () => {
  it('starts verification, verifies, and only then allows assignment; the citizen only ever sees "received"', async () => {
    const w = await world();
    const id = await report(w.citizen);

    expect((await post(w.dispatcher, `${id}/assign`, { officerId: w.officer.id })).body.error.code).toBe('VERIFY_FIRST');

    const started = await post(w.dispatcher, `${id}/start-verification`);
    expect(started.status).toBe(200);
    expect(started.body.data.status).toBe('under_verification');
    expect(started.body.data.timeline.at(-1)).toMatchObject({ type: 'status_change', fromStatus: 'new', toStatus: 'under_verification', visibility: 'internal' });
    expect((await post(w.dispatcher, `${id}/start-verification`)).status).toBe(409);
    expect((await post(w.dispatcher, `${id}/assign`, { officerId: w.officer.id })).body.error.code).toBe('VERIFY_FIRST');
    expect((await h.as(w.citizen).get(`/reports/police/${id}`)).body.data.status).toBe('received');

    const verified = await post(w.dispatcher, `${id}/triage`, { priority: 'high', note: 'Called the reporter; details confirmed.' });
    expect(verified.body.data).toMatchObject({ status: 'triaged', priority: 'high' });
    expect(verified.body.data.timeline.some((t: { toStatus?: string }) => t.toStatus === 'triaged')).toBe(true);
    expect((await post(w.dispatcher, `${id}/assign`, { officerId: w.officer.id })).body.data.status).toBe('assigned');

    const actions = (await AuditLogModel.find({ targetId: id }).sort({ createdAt: 1 }).lean()).map((a) => a.action);
    expect(actions).toEqual(['case.start_verification', 'case.triage', 'case.assign']);
  });

  it('lets an SOS be dispatched immediately, without verification', async () => {
    const w = await world();
    const sos = (await h.as(w.citizen).post('/sos', { location: kathmandu })).body.data.id as string;
    expect((await post(w.dispatcher, `${sos}/assign`, { officerId: w.officer.id })).body.data.status).toBe('assigned');
  });

  it('rejects a case under verification only with a reason, and the reporter sees it', async () => {
    const w = await world();
    const id = await report(w.citizen);
    await post(w.dispatcher, `${id}/start-verification`);
    expect((await post(w.dispatcher, `${id}/reject`, { reason: 'no' })).status).toBe(400);
    expect((await post(w.dispatcher, `${id}/reject`, { reason: 'The address given does not exist.' })).body.data.status).toBe('rejected');
    expect((await h.as(w.citizen).get(`/reports/police/${id}`)).body.data.status).toBe('not_accepted');
  });

  it('refuses officers the verification actions', async () => {
    const w = await world();
    const id = await report(w.citizen);
    expect((await post(w.officer, `${id}/start-verification`)).status).toBe(403);
  });
});

describe('GET /police/stats', () => {
  async function seed(w: World) {
    const pending = await report(w.citizen);
    const checking = await report(w.citizen);
    await post(w.dispatcher, `${checking}/start-verification`);
    const verifiedId = await report(w.citizen);
    await post(w.dispatcher, `${verifiedId}/triage`, { priority: 'low' });
    const assigned = await report(w.citizen);
    await post(w.dispatcher, `${assigned}/triage`, { priority: 'medium' });
    await post(w.dispatcher, `${assigned}/assign`, { officerId: w.officer.id });
    const rejected = await report(w.citizen);
    await post(w.dispatcher, `${rejected}/reject`, { reason: 'Duplicate of an earlier case.' });
    await h.as(w.citizen).post('/reports/police', { category: 'theft', description: 'Bag snatched near the lakeside.', location: { ...kathmandu, longitude: 83.98, latitude: 28.21 } });
    return { pending, checking, verifiedId, assigned, rejected };
  }

  it('counts cases by workflow stage and officer availability, for the caller’s stations only', async () => {
    const w = await world();
    await seed(w);
    const res = await h.as(w.dispatcher).get('/police/stats');
    expect(res.status).toBe(200);
    expect(res.body.data.cases).toMatchObject({ total: 5, pending: 1, underVerification: 1, verified: 1, assigned: 1, inProgress: 0, completed: 0, rejected: 1 });
    expect(res.body.data.officers).toEqual({ total: 3, onDuty: 2, available: 1 });
    expect(res.body.data.casesPerDay).toHaveLength(14);
    expect(res.body.data.casesPerDay.at(-1).count).toBe(5);

    const other = await h.as(w.dispatcherB).get('/police/stats');
    expect(other.body.data.cases.total).toBe(1);
    expect((await h.as(w.admin).get(`/police/stats?stationId=${String(w.stationB._id)}`)).body.data.cases.total).toBe(0);
  });

  it('is for dispatchers and admins only', async () => {
    const w = await world();
    expect((await h.as(w.officer).get('/police/stats')).status).toBe(403);
    expect((await h.as(w.citizen).get('/police/stats')).status).toBe(403);
    const gov = await h.signUp('government_admin');
    expect((await h.as(gov).get('/police/stats')).status).toBe(403);
  });
});

describe('GET /police/cases/:id/tracking — only during an authorised, active assignment', () => {
  async function assignedCase(w: World) {
    const id = await report(w.citizen);
    await post(w.dispatcher, `${id}/triage`, { priority: 'high' });
    await post(w.dispatcher, `${id}/assign`, { officerId: w.officer.id });
    return id;
  }
  const share = (officer: TestUser, longitude: number, latitude: number) => h.as(officer).put('/police/me/duty', { dutyStatus: 'on_duty', location: { longitude, latitude, accuracyMeters: 8 } });

  it('is refused before assignment', async () => {
    const w = await world();
    const id = await report(w.citizen);
    const res = await h.as(w.dispatcher).get(`/police/cases/${id}/tracking`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('TRACKING_NOT_ACTIVE');
  });

  it('returns the assigned officers’ positions only — never other on-duty officers — and is not cacheable', async () => {
    const w = await world();
    const id = await assignedCase(w);
    await share(w.officer, 85.31, 27.705);
    await share(w.spare, 85.33, 27.71); // on duty, but not on this case
    const res = await h.as(w.dispatcher).get(`/police/cases/${id}/tracking`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toMatch(/no-store/);
    expect(res.body.data.incidentLocation.coordinates).toEqual([85.324, 27.7172]);
    expect(res.body.data.officers).toHaveLength(1);
    expect(res.body.data.officers[0]).toMatchObject({ officerId: w.officer.id, role: 'primary', location: { type: 'Point', coordinates: [85.31, 27.705] }, stale: false });
    expect(res.body.data.policy).toMatch(/No location history/);
  });

  it('flags old positions as stale, and shows no position at all rather than guessing', async () => {
    const w = await world();
    const id = await assignedCase(w);
    await PoliceOfficerModel.updateOne({ user: w.officer._id }, { $set: { lastLocationAt: new Date(Date.now() - 10 * 60_000) } });
    const old = (await h.as(w.dispatcher).get(`/police/cases/${id}/tracking`)).body.data.officers[0];
    expect(old.location).toBeDefined();
    expect(old.locationAgeSeconds).toBeGreaterThanOrEqual(600);
    expect(old.stale).toBe(true);

    await PoliceOfficerModel.updateOne({ user: w.officer._id }, { $unset: { lastLocation: 1, lastLocationAt: 1 } });
    const none = (await h.as(w.dispatcher).get(`/police/cases/${id}/tracking`)).body.data.officers[0];
    expect(none.location).toBeUndefined();
    expect(none.stale).toBe(true);
  });

  it('is scoped: other stations get 404, officers and citizens 403', async () => {
    const w = await world();
    const id = await assignedCase(w);
    expect((await h.as(w.dispatcherB).get(`/police/cases/${id}/tracking`)).status).toBe(404);
    expect((await h.as(w.officer).get(`/police/cases/${id}/tracking`)).status).toBe(403);
    expect((await h.as(w.citizen).get(`/police/cases/${id}/tracking`)).status).toBe(403);
  });

  it('records each viewer in the audit log, once per window, however often they poll', async () => {
    const w = await world();
    const id = await assignedCase(w);
    for (let i = 0; i < 3; i++) await h.as(w.dispatcher).get(`/police/cases/${id}/tracking`);
    await h.as(w.admin).get(`/police/cases/${id}/tracking`);
    const entries = await AuditLogModel.find({ action: 'case.track_officers', targetId: id }).lean();
    expect(entries.map((e) => String(e.actor)).sort()).toEqual([w.dispatcher.id, w.admin.id].sort());
  });

  it('stops as soon as the officer resolves the case', async () => {
    const w = await world();
    const id = await assignedCase(w);
    await post(w.officer, `${id}/acknowledge`);
    await post(w.officer, `${id}/status`, { status: 'on_scene' });
    expect((await h.as(w.dispatcher).get(`/police/cases/${id}/tracking`)).status).toBe(200);
    await post(w.officer, `${id}/resolve`, { outcomeCode: 'resolved_on_scene', note: 'Bike recovered.' });
    expect((await h.as(w.dispatcher).get(`/police/cases/${id}/tracking`)).body.error.code).toBe('TRACKING_NOT_ACTIVE');
  });
});

describe('GET /police/officers/:id/assignments', () => {
  it('shows every assignment the officer held, including declined ones, newest first', async () => {
    const w = await world();
    const first = await report(w.citizen);
    await post(w.dispatcher, `${first}/triage`, { priority: 'medium' });
    await post(w.dispatcher, `${first}/assign`, { officerId: w.officer.id });
    await post(w.officer, `${first}/decline`, { reason: 'Vehicle broke down on the ring road.' });
    const second = await report(w.citizen);
    await post(w.dispatcher, `${second}/triage`, { priority: 'high' });
    await post(w.dispatcher, `${second}/assign`, { officerId: w.officer.id });

    const res = await h.as(w.dispatcher).get(`/police/officers/${w.officer.id}/assignments`);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.data[0]).toMatchObject({ status: 'assigned', case: { id: second, priority: 'high' } });
    expect(res.body.data[1]).toMatchObject({ status: 'declined', declinedReason: 'Vehicle broke down on the ring road.', case: { id: first } });
  });

  it('hides officers of other stations', async () => {
    const w = await world();
    expect((await h.as(w.dispatcherB).get(`/police/officers/${w.officer.id}/assignments`)).status).toBe(404);
    expect((await h.as(w.officer).get(`/police/officers/${w.officer.id}/assignments`)).status).toBe(403);
  });
});

describe('GET /police/me/duty', () => {
  it('lets an officer read their own duty status and position, (citizens cannot)', async () => {
    const w = await world();
    const mine = await h.as(w.officer).get('/police/me/duty');
    expect(mine.status).toBe(200);
    expect(mine.headers['cache-control']).toContain('no-store');
    expect(mine.body.data).toMatchObject({ id: w.officer.id, dutyStatus: 'on_duty' });
    expect(mine.body.data.lastLocation).toBeDefined();

    expect((await h.as(w.officer).put('/police/me/duty').send({ dutyStatus: 'off_duty' })).status).toBe(200);
    const off = (await h.as(w.officer).get('/police/me/duty')).body.data;
    expect(off.dutyStatus).toBe('off_duty');
    expect(off.lastLocation).toBeUndefined();

    expect((await h.as(w.citizen).get('/police/me/duty')).status).toBe(403);
  });
});

describe('audit trail', () => {
  it('records every assignment and status change of a case, by whom', async () => {
    const w = await world();
    const id = await report(w.citizen);
    for (const [user, path, body] of [
      [w.dispatcher, 'triage', { priority: 'high' }],
      [w.dispatcher, 'assign', { officerId: w.officer.id }],
      [w.officer, 'acknowledge', {}],
      [w.officer, 'status', { status: 'en_route' }],
      [w.officer, 'status', { status: 'on_scene' }],
      [w.officer, 'resolve', { outcomeCode: 'resolved_on_scene', note: 'Both parties calmed.' }],
      [w.dispatcher, 'close', {}],
    ] as const) {
      const res = await post(user, `${id}/${path}`, body);
      expect(res.status, `${path}: ${JSON.stringify(res.body)}`).toBe(200);
    }
    const entries = await AuditLogModel.find({ targetId: id }).sort({ createdAt: 1, _id: 1 }).lean();
    expect(entries.map((e) => e.action)).toEqual([
      'case.triage',
      'case.assign',
      'case.acknowledge',
      'case.field_status',
      'case.field_status',
      'case.resolve',
      'case.close',
    ]);
    expect(entries.find((e) => e.action === 'case.resolve')?.actorRole).toBe('police_officer');
    expect(entries.filter((e) => e.action === 'case.field_status').map((e) => e.summary)).toEqual([
      expect.stringContaining('acknowledged → en_route'),
      expect.stringContaining('en_route → on_scene'),
    ]);
  });
});
