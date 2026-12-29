import { trusted } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { AuditLogModel } from '../../src/modules/audit/auditLog.model.js';
import { AssignmentModel } from '../../src/modules/police/assignment.model.js';
import { NotificationModel } from '../../src/modules/notifications/notification.model.js';
import { PoliceCaseModel } from '../../src/modules/police/policeCase.model.js';
import { PoliceOfficerModel } from '../../src/modules/police/policeOfficer.model.js';
import { PoliceStationModel } from '../../src/modules/police/policeStation.model.js';
import { createHarness, type TestUser } from '../helpers/harness.js';
import { useTestDatabase } from '../helpers/testDatabase.js';

useTestDatabase();
const h = createHarness();

const kathmandu = { longitude: 85.324, latitude: 27.7172, accuracyMeters: 12 };
const pokhara = { longitude: 83.98, latitude: 28.21, accuracyMeters: 20 };

/** Two stations (Kathmandu, Pokhara), their police staff, and one citizen. */
async function world() {
  const stationA = await h.defaultStation(); // Kathmandu
  const stationB = await PoliceStationModel.create({
    name: 'Pokhara',
    code: 'PKR-01',
    districtCode: 'KAS',
    location: { type: 'Point', coordinates: [83.98, 28.21] },
  });
  const citizen = await h.signUp('citizen', { displayName: 'Sita Gurung' });
  const dispatcherA = await h.signUp('dispatcher', { stationIds: [stationA._id] });
  const adminA = await h.signUp('police_admin', { stationIds: [stationA._id] });
  const officer1 = await h.signUp('police_officer', {
    stationIds: [stationA._id],
    dutyStatus: 'on_duty',
  });
  const officer2 = await h.signUp('police_officer', {
    stationIds: [stationA._id],
    dutyStatus: 'on_duty',
  });
  const sleeping = await h.signUp('police_officer', {
    stationIds: [stationA._id],
    dutyStatus: 'off_duty',
  });
  const dispatcherB = await h.signUp('dispatcher', { stationIds: [stationB._id] });
  const officerB = await h.signUp('police_officer', {
    stationIds: [stationB._id],
    dutyStatus: 'on_duty',
  });
  return {
    stationA,
    stationB,
    citizen,
    dispatcherA,
    adminA,
    officer1,
    officer2,
    sleeping,
    dispatcherB,
    officerB,
  };
}
type World = Awaited<ReturnType<typeof world>>;

async function report(citizen: TestUser, at = kathmandu, overrides: Record<string, unknown> = {}) {
  const res = await h.as(citizen).post('/reports/police', {
    category: 'theft',
    description: 'Motorbike stolen outside the market.',
    location: at,
    ...overrides,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data.id as string;
}
/** A citizen report that a station-A dispatcher has verified (non-SOS cases must be verified before assignment). */
async function verified(w: World, at = kathmandu, overrides: Record<string, unknown> = {}) {
  const id = await report(w.citizen, at, overrides);
  const res = await h.as(w.dispatcherA).post(`/police/cases/${id}/triage`, { priority: 'medium' });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return id;
}
const sos = async (citizen: TestUser, at = kathmandu) =>
  (await h.as(citizen).post('/sos', { location: at })).body.data.id as string;

describe('dispatch queue and scoping', () => {
  it('orders by urgency, then arrival; SOS comes first', async () => {
    const w = await world();
    const low = await report(w.citizen);
    const sosId = await sos(w.citizen);
    const mid = await report(w.citizen);
    await h.as(w.dispatcherA).post(`/police/cases/${low}/triage`, { priority: 'low' });

    const queue = (await h.as(w.dispatcherA).get('/police/cases')).body.data as Array<{
      id: string;
      priority: string;
    }>;
    expect(queue.map((c) => c.id)).toEqual([sosId, mid, low]);
    expect(queue.map((c) => c.priority)).toEqual(['critical', 'medium', 'low']);
    const newest = (await h.as(w.dispatcherA).get('/police/cases?sortBy=createdAt&order=desc')).body
      .data;
    expect(newest[0].id).toBe(mid);
  });

  it('shows a dispatcher only their stations’ cases; foreign cases are 404, not 403', async () => {
    const w = await world();
    const inA = await report(w.citizen);
    const inB = await report(w.citizen, pokhara);

    expect(
      (await h.as(w.dispatcherA).get('/police/cases')).body.data.map((c: { id: string }) => c.id),
    ).toEqual([inA]);
    expect(
      (await h.as(w.dispatcherB).get('/police/cases')).body.data.map((c: { id: string }) => c.id),
    ).toEqual([inB]);
    expect((await h.as(w.dispatcherA).get(`/police/cases/${inB}`)).status).toBe(404);
    const filtered = await h
      .as(w.dispatcherA)
      .get(`/police/cases?stationId=${String(w.stationB._id)}`);
    expect(filtered.body.data).toEqual([]);
  });

  it('answers 404 (never a leak) for every action on a case outside your scope', async () => {
    const w = await world();
    const inB = await report(w.citizen, pokhara);
    const attempts: Array<[string, object]> = [
      ['triage', { priority: 'high' }],
      ['assign', { officerId: w.officer1.id }],
      ['reassign', { officerId: w.officer1.id, reason: 'Testing the boundary' }],
      ['reject', { reason: 'Testing the boundary' }],
      ['close', {}],
      ['notes', { text: 'sneaky note' }],
      ['reveal-reporter', { reason: 'Testing the boundary now' }],
    ];
    for (const [action, body] of attempts) {
      expect(
        (await h.as(w.dispatcherA).post(`/police/cases/${inB}/${action}`, body)).status,
        action,
      ).toBe(404);
    }
    expect((await PoliceCaseModel.findById(inB))?.status).toBe('new');
    expect(await AuditLogModel.countDocuments({ action: 'case.reveal_reporter' })).toBe(0);
  });

  it('shows an officer only the cases assigned to them', async () => {
    const w = await world();
    const mine = await verified(w);
    const notMine = await report(w.citizen);
    await h.as(w.dispatcherA).post(`/police/cases/${mine}/assign`, { officerId: w.officer1.id });

    expect(
      (await h.as(w.officer1).get('/police/cases')).body.data.map((c: { id: string }) => c.id),
    ).toEqual([mine]);
    expect((await h.as(w.officer2).get('/police/cases')).body.data).toEqual([]);
    expect((await h.as(w.officer1).get(`/police/cases/${notMine}`)).status).toBe(404);
    expect((await h.as(w.officer2).get(`/police/cases/${mine}`)).status).toBe(404);
    for (const forbidden of ['triage', 'assign', 'close', 'reject']) {
      expect(
        (await h.as(w.officer1).post(`/police/cases/${mine}/${forbidden}`, {})).status,
        forbidden,
      ).toBe(403);
    }
  });

  it('never exposes the citizen’s identity in any staff case payload', async () => {
    const w = await world();
    const id = await verified(w);
    await h.as(w.dispatcherA).post(`/police/cases/${id}/assign`, { officerId: w.officer1.id });
    const payloads = [
      await h.as(w.dispatcherA).get('/police/cases'),
      await h.as(w.dispatcherA).get(`/police/cases/${id}`),
      await h.as(w.adminA).get(`/police/cases/${id}`),
      await h.as(w.officer1).get(`/police/cases/${id}`),
      await h.as(w.officer1).get('/police/me/assignments'),
    ];
    for (const res of payloads) {
      const text = JSON.stringify(res.body);
      expect(text).not.toContain(w.citizen.identifier);
      expect(text).not.toContain('Sita Gurung');
      expect(text).not.toContain(w.citizen.id);
      expect(text).toContain('Citizen-');
    }
  });
});

describe('triage and assignment', () => {
  it('triages, then assigns; the officer is notified and the citizen is told', async () => {
    const w = await world();
    const id = await report(w.citizen);
    const triaged = await h
      .as(w.dispatcherA)
      .post(`/police/cases/${id}/triage`, { priority: 'high', note: 'Thief still nearby.' });
    expect(triaged.body.data).toMatchObject({ status: 'triaged', priority: 'high' });

    const assigned = await h
      .as(w.dispatcherA)
      .post(`/police/cases/${id}/assign`, { officerId: w.officer1.id });
    expect(assigned.status).toBe(200);
    expect(assigned.body.data.status).toBe('assigned');
    expect(assigned.body.data.ackDeadlineAt).toBeTruthy();
    expect(assigned.body.data.assignments).toHaveLength(1);
    expect(assigned.body.data.assignments[0]).toMatchObject({
      officerId: w.officer1.id,
      role: 'primary',
      status: 'assigned',
      officerName: expect.any(String),
      badgeNumber: expect.any(String),
    });

    const note = await NotificationModel.findOne({
      user: w.officer1._id,
      type: 'case_assigned',
    }).lean();
    expect(note?.body).toMatch(/^Case PC-\d{4}-\d{6} has been assigned to you\.$/);
    expect(JSON.stringify(note)).not.toContain('motorbike');

    const mine = (await h.as(w.citizen).get(`/reports/police/${id}`)).body.data;
    expect(mine.status).toBe('responder_assigned');
    expect(mine.timeline.at(-1).message).toBe('A responder has been assigned.');
    expect(await AuditLogModel.countDocuments({ action: 'case.triage' })).toBe(1);
    expect(await AuditLogModel.countDocuments({ action: 'case.assign' })).toBe(1);
  });

  it('refuses unsuitable officers: off duty, other station, not an officer, unknown', async () => {
    const w = await world();
    const id = await verified(w);
    const assign = (officerId: string) =>
      h.as(w.dispatcherA).post(`/police/cases/${id}/assign`, { officerId });

    const offDuty = await assign(w.sleeping.id);
    expect(offDuty.status).toBe(409);
    expect(offDuty.body.error.code).toBe('OFFICER_NOT_AVAILABLE');
    const elsewhere = await assign(w.officerB.id);
    expect(elsewhere.status).toBe(400);
    expect(elsewhere.body.error.details[0].code).toBe('OFFICER_NOT_AT_STATION');
    expect((await assign(w.dispatcherA.id)).status).toBe(400); // a dispatcher is not an officer
    expect((await assign(w.citizen.id)).status).toBe(400);
    expect((await assign('0123456789abcdef01234567')).status).toBe(400);
    expect(await AssignmentModel.countDocuments()).toBe(0);
    expect((await PoliceCaseModel.findById(id))?.status).toBe('triaged'); // unchanged by the refused attempts
  });

  it('guarantees a single primary officer even when two dispatchers assign at the same instant', async () => {
    const w = await world();
    const second = await h.signUp('dispatcher', { stationIds: [w.stationA._id] });
    const id = await verified(w);
    const [a, b] = await Promise.all([
      h.as(w.dispatcherA).post(`/police/cases/${id}/assign`, { officerId: w.officer1.id }),
      h.as(second).post(`/police/cases/${id}/assign`, { officerId: w.officer2.id }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(
      await AssignmentModel.countDocuments({ case: id, role: 'primary', isActive: true }),
    ).toBe(1);
    expect(
      await AssignmentModel.countDocuments({ case: id, status: 'cancelled' }),
    ).toBeLessThanOrEqual(1);
    // the loser did not leave a live second assignment behind
    expect(await AssignmentModel.countDocuments({ case: id, isActive: true })).toBe(1);
  });

  it('supports support officers only after a primary exists, and rejects double assignment', async () => {
    const w = await world();
    const id = await verified(w);
    const early = await h
      .as(w.dispatcherA)
      .post(`/police/cases/${id}/assign`, { officerId: w.officer2.id, role: 'support' });
    expect(early.body.error.code).toBe('NO_PRIMARY_OFFICER');
    await h.as(w.dispatcherA).post(`/police/cases/${id}/assign`, { officerId: w.officer1.id });
    expect(
      (await h.as(w.dispatcherA).post(`/police/cases/${id}/assign`, { officerId: w.officer2.id }))
        .body.error.code,
    ).toBe('ALREADY_ASSIGNED');
    const support = await h
      .as(w.dispatcherA)
      .post(`/police/cases/${id}/assign`, { officerId: w.officer2.id, role: 'support' });
    expect(support.status).toBe(200);
    expect(support.body.data.assignments.map((a: { role: string }) => a.role).sort()).toEqual([
      'primary',
      'support',
    ]);
    expect(
      (
        await h
          .as(w.dispatcherA)
          .post(`/police/cases/${id}/assign`, { officerId: w.officer2.id, role: 'support' })
      ).status,
    ).toBe(409);
  });

  it('rejects an unactionable case with a reason the citizen sees', async () => {
    const w = await world();
    const id = await report(w.citizen);
    expect((await h.as(w.dispatcherA).post(`/police/cases/${id}/reject`, {})).status).toBe(400);
    const res = await h.as(w.dispatcherA).post(`/police/cases/${id}/reject`, {
      reason: 'Duplicate of an existing case at this location.',
    });
    expect(res.body.data.status).toBe('rejected');
    const mine = (await h.as(w.citizen).get(`/reports/police/${id}`)).body.data;
    expect(mine.status).toBe('not_accepted');
    expect(mine.timeline.at(-1).message).toBe(
      'Your report could not be acted on: Duplicate of an existing case at this location.',
    );
    expect(
      (await h.as(w.dispatcherA).post(`/police/cases/${id}/assign`, { officerId: w.officer1.id }))
        .status,
    ).toBe(409);
  });
});

describe('field workflow, seen from both sides', () => {
  async function assigned(w: World) {
    const id = await verified(w);
    await h.as(w.dispatcherA).post(`/police/cases/${id}/assign`, { officerId: w.officer1.id });
    return id;
  }

  it('runs assigned → acknowledged → en route → on scene → resolved → closed with the citizen kept informed', async () => {
    const w = await world();
    const id = await assigned(w);
    const statusOf = async () =>
      (await h.as(w.citizen).get(`/reports/police/${id}`)).body.data.status as string;

    expect(
      (await h.as(w.officer1).post(`/police/cases/${id}/status`, { status: 'en_route' })).body.error
        .code,
    ).toBe('ACKNOWLEDGE_FIRST');
    expect((await h.as(w.officer1).post(`/police/cases/${id}/acknowledge`)).body.data.status).toBe(
      'acknowledged',
    );
    expect((await h.as(w.officer1).post(`/police/cases/${id}/acknowledge`)).body.error.code).toBe(
      'ALREADY_ACKNOWLEDGED',
    );

    expect(
      (await h.as(w.officer1).post(`/police/cases/${id}/status`, { status: 'en_route' })).body.data
        .status,
    ).toBe('en_route');
    expect(await statusOf()).toBe('responder_on_the_way');
    expect(
      (
        await h
          .as(w.officer1)
          .post(`/police/cases/${id}/status`, { status: 'on_scene', note: 'At the market gate.' })
      ).body.data.status,
    ).toBe('on_scene');
    expect(await statusOf()).toBe('responder_on_scene');

    const resolved = await h.as(w.officer1).post(`/police/cases/${id}/resolve`, {
      outcomeCode: 'resolved_on_scene',
      note: 'Bike recovered.',
    });
    expect(resolved.body.data).toMatchObject({
      status: 'resolved',
      outcomeCode: 'resolved_on_scene',
    });
    expect(resolved.body.data.assignments[0].status).toBe('completed');
    expect(await statusOf()).toBe('resolved');

    expect((await h.as(w.officer1).post(`/police/cases/${id}/close`)).status).toBe(403); // officers resolve, dispatchers close
    const closed = await h
      .as(w.dispatcherA)
      .post(`/police/cases/${id}/close`, { note: 'Reviewed.' });
    expect(closed.body.data.status).toBe('closed');
    expect(await statusOf()).toBe('closed');
    expect(await PoliceCaseModel.findById(id)).toMatchObject({ closedBy: w.dispatcherA._id });

    const citizenView = (await h.as(w.citizen).get(`/reports/police/${id}`)).body.data;
    expect(citizenView.timeline.map((t: { message: string }) => t.message)).toEqual([
      'Your report was received and is waiting for a dispatcher.',
      'A responder has been assigned.',
      'A responder is on the way.',
      'A responder has arrived.',
      'Your case has been resolved.',
      'Your case has been closed.',
    ]);
    expect(JSON.stringify(citizenView)).not.toMatch(/Bike recovered|At the market gate|Reviewed/); // internal notes stay internal
    const staffView = (await h.as(w.dispatcherA).get(`/police/cases/${id}`)).body.data.timeline.map(
      (t: { note?: string }) => t.note,
    );
    expect(staffView).toEqual(
      expect.arrayContaining(['Bike recovered.', 'At the market gate.', 'Reviewed.']),
    );

    const notices = await NotificationModel.find({
      user: w.citizen._id,
      type: 'case_update',
    }).lean();
    expect(notices.map((n) => n.body)).toEqual(
      expect.arrayContaining([
        'A responder is on the way.',
        'A responder has arrived.',
        'Your case has been resolved.',
        'Your case has been closed.',
      ]),
    );
    expect(await AuditLogModel.countDocuments({ action: 'case.close' })).toBe(1);
  });

  it('refuses to repeat close, reject or progress updates (no second audit entry or notification)', async () => {
    const w = await world();
    const id = await assigned(w);
    await h.as(w.officer1).post(`/police/cases/${id}/acknowledge`);
    await h.as(w.officer1).post(`/police/cases/${id}/status`, { status: 'en_route' });
    const repeat = await h
      .as(w.officer1)
      .post(`/police/cases/${id}/status`, { status: 'en_route' });
    expect(repeat.status).toBe(409);
    expect(repeat.body.error.code).toBe('ALREADY_IN_STATE');
    await h.as(w.officer1).post(`/police/cases/${id}/status`, { status: 'on_scene' });
    await h
      .as(w.officer1)
      .post(`/police/cases/${id}/resolve`, { outcomeCode: 'resolved_on_scene' });
    expect(
      (
        await h
          .as(w.officer1)
          .post(`/police/cases/${id}/resolve`, { outcomeCode: 'resolved_on_scene' })
      ).status,
    ).toBeGreaterThanOrEqual(400);

    expect((await h.as(w.dispatcherA).post(`/police/cases/${id}/close`)).status).toBe(200);
    const closedAgain = await h.as(w.adminA).post(`/police/cases/${id}/close`);
    expect(closedAgain.status).toBe(409);
    expect(closedAgain.body.error.code).toBe('ALREADY_IN_STATE');
    expect(await AuditLogModel.countDocuments({ action: 'case.close' })).toBe(1);
    expect(
      await NotificationModel.countDocuments({
        user: w.citizen._id,
        body: 'Your case has been closed.',
      }),
    ).toBe(1);
    expect(String((await PoliceCaseModel.findById(id))?.closedBy)).toBe(w.dispatcherA.id);

    const other = await report(w.citizen);
    await h
      .as(w.dispatcherA)
      .post(`/police/cases/${other}/reject`, { reason: 'Not a police matter.' });
    expect(
      (
        await h
          .as(w.adminA)
          .post(`/police/cases/${other}/reject`, { reason: 'Rejecting a second time.' })
      ).status,
    ).toBe(409);
    expect(await AuditLogModel.countDocuments({ action: 'case.reject' })).toBe(1);
  });

  it('blocks skipping steps and acting without being the assigned primary', async () => {
    const w = await world();
    const id = await assigned(w);
    expect((await h.as(w.officer2).post(`/police/cases/${id}/acknowledge`)).status).toBe(404); // not their case
    await h.as(w.officer1).post(`/police/cases/${id}/acknowledge`);
    expect(
      (
        await h
          .as(w.officer1)
          .post(`/police/cases/${id}/resolve`, { outcomeCode: 'resolved_on_scene' })
      ).status,
    ).toBe(409); // not on scene yet
    expect((await h.as(w.dispatcherA).post(`/police/cases/${id}/close`)).status).toBe(409); // not resolved
    expect(
      (await h.as(w.officer1).post(`/police/cases/${id}/status`, { status: 'resolved' })).status,
    ).toBe(400);
    expect(
      (await h.as(w.officer1).post(`/police/cases/${id}/resolve`, { outcomeCode: 'made_up' }))
        .status,
    ).toBe(400);
  });

  it('lets an officer decline before acknowledging; the dispatcher is told and can reassign', async () => {
    const w = await world();
    const id = await assigned(w);
    expect(
      (await h.as(w.officer1).post(`/police/cases/${id}/decline`, { reason: 'x' })).status,
    ).toBe(400);
    const declined = await h.as(w.officer1).post(`/police/cases/${id}/decline`, {
      reason: 'Off duty after a double shift; handing back.',
    });
    expect(declined.status).toBe(200);
    expect(declined.body.data.status).toBe('triaged');
    expect(declined.body.data.assignments[0]).toMatchObject({
      status: 'declined',
      declinedReason: 'Off duty after a double shift; handing back.',
    });
    const told = await NotificationModel.findOne({
      user: w.dispatcherA._id,
      title: 'Assignment declined',
    }).lean();
    expect(told).toBeTruthy();
    expect((await h.as(w.officer1).get(`/police/cases/${id}`)).status).toBe(404); // a declined officer loses access
    expect(
      (await h.as(w.dispatcherA).post(`/police/cases/${id}/assign`, { officerId: w.officer2.id }))
        .status,
    ).toBe(200);
  });

  it('refuses to decline once acknowledged', async () => {
    const w = await world();
    const id = await assigned(w);
    await h.as(w.officer1).post(`/police/cases/${id}/acknowledge`);
    const res = await h
      .as(w.officer1)
      .post(`/police/cases/${id}/decline`, { reason: 'Changed my mind about this.' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CANNOT_DECLINE');
  });

  it('reassigns a case mid-flight, keeps history and cuts off the previous officer', async () => {
    const w = await world();
    const id = await assigned(w);
    await h.as(w.officer1).post(`/police/cases/${id}/acknowledge`);
    await h.as(w.officer1).post(`/police/cases/${id}/status`, { status: 'en_route' });

    expect(
      (
        await h.as(w.dispatcherA).post(`/police/cases/${id}/reassign`, {
          officerId: w.officer1.id,
          reason: 'Same person again',
        })
      ).body.error.code,
    ).toBe('SAME_OFFICER');
    expect(
      (
        await h.as(w.dispatcherA).post(`/police/cases/${id}/reassign`, {
          officerId: w.sleeping.id,
          reason: 'Needs a closer officer',
        })
      ).body.error.code,
    ).toBe('OFFICER_NOT_AVAILABLE');
    expect((await AssignmentModel.findOne({ case: id, officer: w.officer1._id }))?.status).toBe(
      'acknowledged',
    ); // failed attempts changed nothing

    const res = await h.as(w.dispatcherA).post(`/police/cases/${id}/reassign`, {
      officerId: w.officer2.id,
      reason: 'Officer’s vehicle broke down.',
    });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('assigned'); // the new officer must acknowledge afresh
    expect(
      res.body.data.assignments.map(
        (a: { officerId: string; status: string }) =>
          `${a.officerId === w.officer1.id ? 'old' : 'new'}:${a.status}`,
      ),
    ).toEqual(['old:reassigned', 'new:assigned']);

    expect((await h.as(w.officer1).get(`/police/cases/${id}`)).status).toBe(404);
    expect(
      (await h.as(w.officer1).post(`/police/cases/${id}/status`, { status: 'on_scene' })).status,
    ).toBe(404);
    expect((await h.as(w.officer2).post(`/police/cases/${id}/acknowledge`)).body.data.status).toBe(
      'acknowledged',
    );
    expect(
      await NotificationModel.countDocuments({ user: w.officer1._id, title: 'Assignment removed' }),
    ).toBe(1);
    expect(await AuditLogModel.countDocuments({ action: 'case.reassign' })).toBe(1);
  });

  it('lists an officer’s active assignments', async () => {
    const w = await world();
    const id = await assigned(w);
    const list = await h.as(w.officer1).get('/police/me/assignments');
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({
      assignment: { role: 'primary', status: 'assigned' },
      case: { id },
    });
    expect((await h.as(w.officer2).get('/police/me/assignments')).body.data).toEqual([]);
  });
});

describe('notes', () => {
  it('are internal by default; only dispatchers/admins can write text the citizen sees', async () => {
    const w = await world();
    const id = await verified(w);
    await h.as(w.dispatcherA).post(`/police/cases/${id}/assign`, { officerId: w.officer1.id });

    expect(
      (
        await h
          .as(w.officer1)
          .post(`/police/cases/${id}/notes`, { text: 'Witness saw a red scooter.' })
      ).status,
    ).toBe(201);
    expect(
      (
        await h.as(w.officer1).post(`/police/cases/${id}/notes`, {
          text: 'Please bring your ID.',
          visibility: 'reporter',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await h.as(w.dispatcherA).post(`/police/cases/${id}/notes`, {
          text: 'Please bring your ID to the station.',
          visibility: 'reporter',
        })
      ).status,
    ).toBe(201);
    expect((await h.as(w.dispatcherA).post(`/police/cases/${id}/notes`, { text: '' })).status).toBe(
      400,
    );

    const citizenView = JSON.stringify((await h.as(w.citizen).get(`/reports/police/${id}`)).body);
    expect(citizenView).toContain('Please bring your ID to the station.');
    expect(citizenView).not.toContain('red scooter');
  });

  it('cannot be added to a closed case, and the timeline cannot be edited', async () => {
    const w = await world();
    const id = await report(w.citizen);
    await h
      .as(w.dispatcherA)
      .post(`/police/cases/${id}/reject`, { reason: 'Not a police matter.' });
    expect(
      (await h.as(w.dispatcherA).post(`/police/cases/${id}/notes`, { text: 'Too late for notes.' }))
        .status,
    ).toBe(409);
    expect(
      h.registry.routes.filter(
        (r) => r.path.includes('notes') && ['put', 'patch', 'delete'].includes(r.method),
      ),
    ).toEqual([]);
  });
});

describe('reveal reporter (audited, justified)', () => {
  it('lets dispatchers and the assigned officer — with a reason — and tells the citizen', async () => {
    const w = await world();
    const id = await verified(w);
    await h.as(w.dispatcherA).post(`/police/cases/${id}/assign`, { officerId: w.officer1.id });
    const reason = 'Need to call the reporter for the exact entrance.';

    expect((await h.as(w.dispatcherA).post(`/police/cases/${id}/reveal-reporter`, {})).status).toBe(
      400,
    );
    expect(
      (await h.as(w.officer2).post(`/police/cases/${id}/reveal-reporter`, { reason })).status,
    ).toBe(404); // not their case
    const byOfficer = await h
      .as(w.officer1)
      .post(`/police/cases/${id}/reveal-reporter`, { reason });
    expect(byOfficer.status).toBe(200);
    expect(byOfficer.headers['cache-control']).toBe('no-store');
    expect(byOfficer.body.data).toMatchObject({
      displayName: 'Sita Gurung',
      phone: w.citizen.identifier,
    });
    expect(
      (await h.as(w.dispatcherA).post(`/police/cases/${id}/reveal-reporter`, { reason })).status,
    ).toBe(200);

    const audits = await AuditLogModel.find({ action: 'case.reveal_reporter' }).lean();
    expect(audits).toHaveLength(2);
    expect(audits.every((a) => a.summary?.includes(reason))).toBe(true);
    expect(JSON.stringify(audits)).not.toContain(w.citizen.identifier);
    expect(
      await NotificationModel.countDocuments({
        user: w.citizen._id,
        title: 'Contact details accessed',
      }),
    ).toBe(2);
  });

  it('takes access away from an officer who was reassigned', async () => {
    const w = await world();
    const id = await report(w.citizen);
    await h.as(w.dispatcherA).post(`/police/cases/${id}/assign`, { officerId: w.officer1.id });
    await h.as(w.dispatcherA).post(`/police/cases/${id}/reassign`, {
      officerId: w.officer2.id,
      reason: 'Closer officer is free.',
    });
    expect(
      (
        await h
          .as(w.officer1)
          .post(`/police/cases/${id}/reveal-reporter`, { reason: 'Still want to call them.' })
      ).status,
    ).toBe(404);
  });
});

describe('officer availability and duty', () => {
  it('shows dispatchers who is on duty, who is free and who is busy — only for their own stations', async () => {
    const w = await world();
    const id = await verified(w);
    await h.as(w.dispatcherA).post(`/police/cases/${id}/assign`, { officerId: w.officer1.id });

    const all = (await h.as(w.dispatcherA).get('/police/officers?limit=50')).body.data as Array<{
      id: string;
      dutyStatus: string;
      available: boolean;
      activeAssignments: number;
      lastLocation?: unknown;
    }>;
    expect(all.map((o) => o.id).sort()).toEqual(
      [w.officer1.id, w.officer2.id, w.sleeping.id].sort(),
    );
    expect(all.find((o) => o.id === w.officer1.id)).toMatchObject({
      dutyStatus: 'on_duty',
      available: false,
      activeAssignments: 1,
    });
    expect(all.find((o) => o.id === w.officer2.id)).toMatchObject({
      dutyStatus: 'on_duty',
      available: true,
      activeAssignments: 0,
    });
    expect(all.find((o) => o.id === w.sleeping.id)).toMatchObject({
      dutyStatus: 'off_duty',
      available: false,
    });
    expect(all.find((o) => o.id === w.sleeping.id)?.lastLocation).toBeUndefined(); // no location off duty
    expect(all.find((o) => o.id === w.officer2.id)?.lastLocation).toBeDefined();

    const free = (await h.as(w.dispatcherA).get('/police/officers?available=true')).body.data;
    expect(free.map((o: { id: string }) => o.id)).toEqual([w.officer2.id]);
    expect(
      (await h.as(w.dispatcherA).get('/police/officers?dutyStatus=off_duty')).body.data.map(
        (o: { id: string }) => o.id,
      ),
    ).toEqual([w.sleeping.id]);
    expect(
      (await h.as(w.dispatcherA).get(`/police/officers?stationId=${String(w.stationB._id)}`)).body
        .data,
    ).toEqual([]);
    expect(
      (await h.as(w.dispatcherB).get('/police/officers')).body.data.map(
        (o: { id: string }) => o.id,
      ),
    ).toEqual([w.officerB.id]);
    expect((await h.as(w.officer1).get('/police/officers')).status).toBe(403);
  });

  it('lets officers go on duty with a position, refuses off duty while busy, and erases the position when off', async () => {
    const w = await world();
    const rookie = await h.signUp('police_officer', { stationIds: [w.stationA._id] });
    const on = await h.as(rookie).put('/police/me/duty', {
      dutyStatus: 'on_duty',
      location: { longitude: 85.32, latitude: 27.7, accuracyMeters: 15 },
    });
    expect(on.status).toBe(200);
    expect(on.body.data).toMatchObject({ dutyStatus: 'on_duty', available: true });
    expect(
      (await PoliceOfficerModel.findOne({ user: rookie._id }))?.lastLocation?.coordinates,
    ).toEqual([85.32, 27.7]);

    expect(
      (
        await h.as(rookie).put('/police/me/duty', {
          dutyStatus: 'on_duty',
          location: { longitude: 27.7, latitude: 85.32 },
        })
      ).status,
    ).toBe(400); // swapped
    expect(
      (
        await h.as(rookie).put('/police/me/duty', {
          dutyStatus: 'off_duty',
          location: { longitude: 85.32, latitude: 27.7 },
        })
      ).status,
    ).toBe(400);

    const id = await verified(w);
    await h.as(w.dispatcherA).post(`/police/cases/${id}/assign`, { officerId: rookie.id });
    const busy = await h.as(rookie).put('/police/me/duty', { dutyStatus: 'off_duty' });
    expect(busy.status).toBe(409);
    expect(busy.body.error.code).toBe('HAS_ACTIVE_ASSIGNMENTS');

    await h.as(w.dispatcherA).post(`/police/cases/${id}/reassign`, {
      officerId: w.officer1.id,
      reason: 'Rookie going off shift.',
    });
    expect((await h.as(rookie).put('/police/me/duty', { dutyStatus: 'off_duty' })).status).toBe(
      200,
    );
    const stored = await PoliceOfficerModel.findOne({ user: rookie._id }).lean();
    expect(stored?.lastLocation).toBeUndefined();
    expect(stored?.lastLocationAt).toBeUndefined();
  });

  it('keeps officers’ positions away from citizens and from other stations', async () => {
    const w = await world();
    expect((await h.as(w.citizen).get('/police/officers')).status).toBe(403);
    const asOtherStation = JSON.stringify((await h.as(w.dispatcherB).get('/police/officers')).body);
    expect(asOtherStation).not.toContain(w.officer1.id);
    expect(
      await PoliceOfficerModel.countDocuments({ lastLocation: trusted({ $exists: true }) }),
    ).toBeGreaterThan(0); // positions exist, just not exposed
  });
});

describe('SOS handling', () => {
  it('puts an SOS at the top of the nearest station’s queue with a short acknowledgement deadline', async () => {
    const w = await world();
    await report(w.citizen);
    const urgent = await sos(w.citizen, pokhara);
    expect(
      (await h.as(w.dispatcherA).get('/police/cases')).body.data.some(
        (c: { id: string }) => c.id === urgent,
      ),
    ).toBe(false);
    const queueB = (await h.as(w.dispatcherB).get('/police/cases')).body.data;
    expect(queueB[0]).toMatchObject({
      id: urgent,
      isSos: true,
      priority: 'critical',
      source: 'sos',
    });
    expect(new Date(queueB[0].ackDeadlineAt).getTime() - Date.now()).toBeLessThan(65_000);
    expect((await h.as(w.dispatcherB).get('/police/cases?isSos=true')).body.data).toHaveLength(1);
    expect((await h.as(w.dispatcherB).get('/police/cases?isSos=false')).body.data).toHaveLength(0);
  });
});
