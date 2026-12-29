import { trusted } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { AuditLogModel } from '../../src/modules/audit/auditLog.model.js';
import { NotificationModel } from '../../src/modules/notifications/notification.model.js';
import { AffectedAreaModel } from '../../src/modules/zones/affectedArea.model.js';
import { DisasterReportModel } from '../../src/modules/reports/disasterReport.model.js';
import { createHarness, type TestUser } from '../helpers/harness.js';
import { useTestDatabase } from '../helpers/testDatabase.js';

useTestDatabase();
const h = createHarness();

const location = { longitude: 85.324, latitude: 27.7172, accuracyMeters: 12 };
async function submit(citizen: TestUser, overrides: Record<string, unknown> = {}) {
  const res = await h.as(citizen).post('/reports/disaster', {
    category: 'flood',
    description: 'River is overflowing into the market.',
    location,
    ...overrides,
  });
  expect(res.status).toBe(201);
  return res.body.data.id as string;
}

describe('verification queue', () => {
  it('shows reports to verifiers and admins with the reporter as a pseudonym only', async () => {
    const citizen = await h.signUp('citizen', { displayName: 'Sita Gurung' });
    const verifier = await h.signUp('government_verifier');
    const admin = await h.signUp('government_admin');
    const id = await submit(citizen);

    for (const staff of [verifier, admin]) {
      const list = await h.as(staff).get('/gov/reports');
      expect(list.status).toBe(200);
      expect(list.body.data[0]).toMatchObject({
        id,
        category: 'flood',
        status: 'submitted',
        incidentLocation: { type: 'Point', coordinates: [85.324, 27.7172] },
      });
      expect(list.body.data[0].reporterPseudonym).toMatch(/^Citizen-/);
      const everything =
        JSON.stringify(list.body) +
        JSON.stringify((await h.as(staff).get(`/gov/reports/${id}`)).body);
      expect(everything).not.toContain(citizen.identifier); // phone
      expect(everything).not.toContain('Sita Gurung'); // name
      expect(everything).not.toContain(citizen.id); // user id
      expect(everything).not.toMatch(/"reporter":|idempotencyKey/); // the id field (the value "reporter" is just a visibility label)
    }
  });

  it('is closed to citizens and police, and is oldest-first by default', async () => {
    const citizen = await h.signUp('citizen');
    const verifier = await h.signUp('government_verifier');
    const first = await submit(citizen, { description: 'First report of the day.' });
    const second = await submit(citizen, { description: 'Second report of the day.' });
    expect((await h.as(await h.signUp('dispatcher')).get('/gov/reports')).status).toBe(403);
    expect((await h.as(citizen).get('/gov/reports')).status).toBe(403);

    const asc = await h.as(verifier).get('/gov/reports');
    expect(asc.body.data.map((r: { id: string }) => r.id)).toEqual([first, second]);
    const desc = await h.as(verifier).get('/gov/reports?order=desc');
    expect(desc.body.data.map((r: { id: string }) => r.id)).toEqual([second, first]);
  });

  it('filters by status, category and date, and paginates', async () => {
    const citizen = await h.signUp('citizen');
    const verifier = await h.signUp('government_verifier');
    const a = await submit(citizen, { category: 'flood' });
    await submit(citizen, { category: 'landslide' });
    await submit(citizen, { category: 'landslide' });
    await h.as(verifier).post(`/gov/reports/${a}/start-review`);

    expect((await h.as(verifier).get('/gov/reports?category=landslide')).body.data).toHaveLength(2);
    expect(
      (await h.as(verifier).get('/gov/reports?status=under_review')).body.data.map(
        (r: { id: string }) => r.id,
      ),
    ).toEqual([a]);
    expect((await h.as(verifier).get('/gov/reports?from=2999-01-01T00:00:00Z')).body.data).toEqual(
      [],
    );
    expect(
      (await h.as(verifier).get('/gov/reports?to=2999-01-01T00:00:00Z')).body.data,
    ).toHaveLength(3);
    const p1 = await h.as(verifier).get('/gov/reports?limit=2&withTotal=true');
    expect(p1.body.meta).toMatchObject({ count: 2, hasMore: true, total: 3 });
    expect(
      (await h.as(verifier).get(`/gov/reports?limit=2&cursor=${p1.body.meta.nextCursor}`)).body
        .data,
    ).toHaveLength(1);
    expect((await h.as(verifier).get('/gov/reports?status=nonsense')).status).toBe(400);
  });

  it('shows the full internal timeline on the detail endpoint, without citizen identity', async () => {
    const citizen = await h.signUp('citizen');
    const verifier = await h.signUp('government_verifier');
    const id = await submit(citizen);
    await h.as(verifier).post(`/gov/reports/${id}/start-review`);
    await h
      .as(verifier)
      .post(`/gov/reports/${id}/verify`, { note: 'Confirmed by the district office.' });
    const detail = (await h.as(verifier).get(`/gov/reports/${id}`)).body.data;
    expect(
      detail.timeline.map((t: { visibility: string; note: string }) => `${t.visibility}:${t.note}`),
    ).toEqual([
      'reporter:Your report was received.',
      'reporter:An official has started reviewing your report.',
      'reporter:Your report was verified by an official.',
      'internal:Confirmed by the district office.',
    ]);
    expect(detail.timeline[1].author).toEqual({ role: 'government_verifier', id: verifier.id });
    expect(detail.timeline[0].author).toBeUndefined();
  });
});

describe('verification actions', () => {
  it('walks start-review → verify, notifies the reporter and audits the decision', async () => {
    const citizen = await h.signUp('citizen');
    const verifier = await h.signUp('government_verifier');
    const id = await submit(citizen);

    expect((await h.as(verifier).post(`/gov/reports/${id}/verify`)).status).toBe(409); // nobody has reviewed it yet
    const started = await h.as(verifier).post(`/gov/reports/${id}/start-review`);
    expect(started.body.data.status).toBe('under_review');
    const verified = await h
      .as(verifier)
      .post(`/gov/reports/${id}/verify`, { note: 'Matches district office report.' });
    expect(verified.status).toBe(200);
    expect(verified.body.data).toMatchObject({
      status: 'verified',
      reviewNote: 'Matches district office report.',
    });
    expect(verified.body.data.reviewedAt).toBeTruthy();

    const notice = await NotificationModel.findOne({
      user: citizen._id,
      type: 'report_status',
    }).lean();
    expect(notice).toMatchObject({
      title: 'Report update',
      body: 'Your disaster report was verified by an official.',
    });
    expect(notice?.related).toMatchObject({ model: 'DisasterReport' });

    const audit = await AuditLogModel.findOne({ action: 'report.verify' }).lean();
    expect(audit).toMatchObject({
      actorRole: 'government_verifier',
      targetType: 'DisasterReport',
      outcome: 'success',
    });
    expect(String(audit?.targetId)).toBe(id);
    expect(JSON.stringify(audit)).not.toContain(citizen.identifier);
  });

  it('verifying a report does NOT create an area or an alert (geographic rule)', async () => {
    const citizen = await h.signUp('citizen');
    const verifier = await h.signUp('government_verifier');
    const id = await submit(citizen);
    await h.as(verifier).post(`/gov/reports/${id}/start-review`);
    await h.as(verifier).post(`/gov/reports/${id}/verify`);
    expect(await AffectedAreaModel.countDocuments()).toBe(0);
    expect(
      await NotificationModel.countDocuments({
        type: trusted({
          $in: ['alert_critical', 'alert_advisory', 'alert_info', 'alert_all_clear'],
        }),
      }),
    ).toBe(0);
    expect(Object.keys((await h.as(verifier).get(`/gov/reports/${id}`)).body.data)).not.toEqual(
      expect.arrayContaining(['area', 'radius', 'geometry', 'zone']),
    );
  });

  it('rejects with a reason the citizen can read; terminal states cannot be reopened', async () => {
    const citizen = await h.signUp('citizen');
    const verifier = await h.signUp('government_verifier');
    const id = await submit(citizen);
    await h.as(verifier).post(`/gov/reports/${id}/start-review`);
    expect((await h.as(verifier).post(`/gov/reports/${id}/reject`, {})).status).toBe(400); // a reason is mandatory
    expect((await h.as(verifier).post(`/gov/reports/${id}/reject`, { reason: 'no' })).status).toBe(
      400,
    );
    const rejected = await h
      .as(verifier)
      .post(`/gov/reports/${id}/reject`, { reason: 'The photo shows a different location.' });
    expect(rejected.body.data).toMatchObject({
      status: 'rejected',
      rejectionReason: 'The photo shows a different location.',
    });

    const seen = (await h.as(citizen).get(`/reports/disaster/${id}`)).body.data;
    expect(seen.status).toBe('not_accepted');
    expect(seen.timeline.at(-1).message).toBe(
      'Your report could not be accepted: The photo shows a different location.',
    );
    expect((await h.as(verifier).post(`/gov/reports/${id}/start-review`)).status).toBe(409);
    expect((await h.as(verifier).post(`/gov/reports/${id}/verify`)).status).toBe(409);
  });

  it('marks duplicates only against a real, different report', async () => {
    const citizen = await h.signUp('citizen');
    const verifier = await h.signUp('government_verifier');
    const original = await submit(citizen);
    const repeat = await submit(citizen);
    await h.as(verifier).post(`/gov/reports/${repeat}/start-review`);

    expect(
      (await h.as(verifier).post(`/gov/reports/${repeat}/duplicate`, { duplicateOf: repeat }))
        .status,
    ).toBe(400);
    expect(
      (
        await h
          .as(verifier)
          .post(`/gov/reports/${repeat}/duplicate`, { duplicateOf: '0123456789abcdef01234567' })
      ).status,
    ).toBe(404);
    const ok = await h
      .as(verifier)
      .post(`/gov/reports/${repeat}/duplicate`, { duplicateOf: original, note: 'Same landslide.' });
    expect(ok.body.data).toMatchObject({ status: 'duplicate', duplicateOf: original });
    expect((await h.as(citizen).get(`/reports/disaster/${repeat}`)).body.data.status).toBe(
      'merged_with_existing_report',
    );
  });

  it('lets only one of two simultaneous reviewers win', async () => {
    const citizen = await h.signUp('citizen');
    const one = await h.signUp('government_verifier');
    const two = await h.signUp('government_verifier');
    const id = await submit(citizen);
    const [a, b] = await Promise.all([
      h.as(one).post(`/gov/reports/${id}/start-review`),
      h.as(two).post(`/gov/reports/${id}/start-review`),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect((await DisasterReportModel.findById(id))?.status).toBe('under_review');
  });

  it('refuses to repeat an action: no overwritten reviewer, duplicate audit entry or second notification', async () => {
    const citizen = await h.signUp('citizen');
    const first = await h.signUp('government_verifier');
    const second = await h.signUp('government_verifier');
    const id = await submit(citizen);

    expect((await h.as(first).post(`/gov/reports/${id}/start-review`)).status).toBe(200);
    const again = await h.as(second).post(`/gov/reports/${id}/start-review`);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ALREADY_IN_STATE');
    expect(String((await DisasterReportModel.findById(id))?.reviewedBy)).toBe(first.id); // the first reviewer keeps it

    await h.as(first).post(`/gov/reports/${id}/verify`);
    expect((await h.as(second).post(`/gov/reports/${id}/verify`)).body.error.code).toBe(
      'ALREADY_IN_STATE',
    );
    expect(await AuditLogModel.countDocuments({ action: 'report.verify' })).toBe(1);
    expect(
      await NotificationModel.countDocuments({ user: citizen._id, type: 'report_status' }),
    ).toBe(1);
  });

  it('keeps the citizen out of every government action', async () => {
    const citizen = await h.signUp('citizen');
    const id = await submit(citizen);
    for (const action of [
      'start-review',
      'verify',
      'reject',
      'request-info',
      'duplicate',
      'reveal-reporter',
    ]) {
      expect((await h.as(citizen).post(`/gov/reports/${id}/${action}`, {})).status, action).toBe(
        403,
      );
    }
    expect((await DisasterReportModel.findById(id))?.status).toBe('submitted');
  });
});

describe('reveal reporter (audited, justified)', () => {
  it('lets only a Government Admin, with a written reason; audits it and tells the reporter', async () => {
    const citizen = await h.signUp('citizen', { displayName: 'Sita Gurung' });
    const verifier = await h.signUp('government_verifier');
    const admin = await h.signUp('government_admin');
    const id = await submit(citizen);
    const reason = 'Need to call the reporter to confirm the exact bridge location.';

    expect(
      (await h.as(verifier).post(`/gov/reports/${id}/reveal-reporter`, { reason })).status,
    ).toBe(403);
    expect((await h.as(admin).post(`/gov/reports/${id}/reveal-reporter`, {})).status).toBe(400);
    expect(
      (await h.as(admin).post(`/gov/reports/${id}/reveal-reporter`, { reason: 'because' })).status,
    ).toBe(400);
    expect(await AuditLogModel.countDocuments({ action: 'report.reveal_reporter' })).toBe(0);

    const res = await h.as(admin).post(`/gov/reports/${id}/reveal-reporter`, { reason });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.data).toEqual({
      displayName: 'Sita Gurung',
      phone: citizen.identifier,
      language: 'ne',
    });

    const audit = await AuditLogModel.findOne({ action: 'report.reveal_reporter' }).lean();
    expect(audit).toMatchObject({ actorRole: 'government_admin', targetType: 'DisasterReport' });
    expect(audit?.summary).toContain(reason);
    expect(JSON.stringify(audit)).not.toContain(citizen.identifier);
    const told = await NotificationModel.findOne({
      user: citizen._id,
      title: 'Contact details accessed',
    });
    expect(told?.body).toMatch(/authorised official/);
  });

  it('answers 404 for unknown reports', async () => {
    const admin = await h.signUp('government_admin');
    expect(
      (
        await h.as(admin).post('/gov/reports/0123456789abcdef01234567/reveal-reporter', {
          reason: 'Calling about a report.',
        })
      ).status,
    ).toBe(404);
  });
});
