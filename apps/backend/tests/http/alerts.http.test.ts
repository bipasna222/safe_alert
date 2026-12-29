import { describe, expect, it } from 'vitest';
import { AlertModel } from '../../src/modules/alerts/alert.model.js';
import { AuditLogModel } from '../../src/modules/audit/auditLog.model.js';
import { NotificationModel } from '../../src/modules/notifications/notification.model.js';
import { UserLocationModel } from '../../src/modules/users/userLocation.model.js';
import { UserModel } from '../../src/modules/users/user.model.js';
import { AffectedAreaModel } from '../../src/modules/zones/affectedArea.model.js';
import { createHarness, type TestUser } from '../helpers/harness.js';
import { approvedZone, inHours, polygon, shareLocation } from '../helpers/govFlows.js';
import { useTestDatabase } from '../helpers/testDatabase.js';

useTestDatabase();
const h = createHarness();

const INSIDE = [85.32, 27.7] as const; // centre of the default zone
const OUTSIDE = [85.6, 27.9] as const; // well away from it
const alertBody = (zoneId: string, extra: Record<string, unknown> = {}) => ({
  zoneId,
  level: 'advisory',
  title: { en: 'Flood warning', ne: 'बाढी चेतावनी' },
  body: { en: 'Move to higher ground now.', ne: 'अहिले माथिल्लो ठाउँमा जानुहोस्।' },
  ...extra,
});

async function setup() {
  const verifier = await h.signUp('government_verifier');
  const admin = await h.signUp('government_admin');
  const approver = await h.signUp('government_admin');
  const zoneId = await approvedZone(h, verifier, approver);
  return { verifier, admin, approver, zoneId };
}
const citizenAt = async (at: readonly [number, number], district?: string): Promise<TestUser> => {
  const citizen = await h.signUp('citizen');
  if (district) await h.as(citizen).patch('/me', { homeArea: { districtCode: district } });
  await shareLocation(h, citizen, at[0], at[1]);
  return citizen;
};
const notice = (user: TestUser) =>
  NotificationModel.findOne({ user: user._id, 'related.model': 'Alert' }).lean();

describe('issuing an alert', () => {
  it('targets people INSIDE the approved zone at critical priority, and informs others at ordinary priority', async () => {
    const { admin, zoneId } = await setup();
    const inside = await citizenAt(INSIDE, 'KAS');
    const outsideButHome = await citizenAt(OUTSIDE, 'KTM');
    const outsideElsewhere = await citizenAt(OUTSIDE, 'KAS');
    const noLocationHome = await h.signUp('citizen');
    await h.as(noLocationHome).patch('/me', { homeArea: { districtCode: 'KTM' } });

    const res = await h
      .as(admin)
      .post(
        '/gov/alerts',
        alertBody(zoneId, { level: 'critical', confirm: true, informDistrictCodes: ['KTM'] }),
      );
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      kind: 'alert',
      level: 'critical',
      status: 'active',
      audience: { inside: 1, outside: 2 },
      zone: { id: zoneId, title: 'Bagmati flood zone' },
    });
    expect(res.body.data.delivery).toMatchObject({
      recipients: 3,
      inside: 1,
      outside: 2,
      read: 0,
      channels: ['in_app'], // this harness runs with PUSH_PROVIDER=disabled
      fanout: 'done',
      push: { enabled: false, messages: 0 },
    });

    expect(await notice(inside)).toMatchObject({
      type: 'alert_critical',
      audience: 'inside_zone',
      priority: 'critical',
      channel: 'in_app',
    });
    for (const informed of [outsideButHome, noLocationHome]) {
      expect(await notice(informed)).toMatchObject({
        type: 'alert_critical',
        audience: 'outside_zone',
        priority: 'normal',
      }); // informational, never critical
    }
    expect(await notice(outsideElsewhere)).toBeNull(); // not inside, not in a listed district: not notified
    expect(await AuditLogModel.countDocuments({ action: 'alert.issue' })).toBe(1);
  });

  it('shows each person the language they use, and no identities in the dashboard payload', async () => {
    const { admin, zoneId } = await setup();
    const nepali = await citizenAt(INSIDE);
    const english = await citizenAt(INSIDE);
    await h.as(nepali).patch('/me', { language: 'ne' });
    await h.as(english).patch('/me', { language: 'en' });
    const res = await h.as(admin).post('/gov/alerts', alertBody(zoneId));
    expect((await notice(nepali))?.title).toBe('बाढी चेतावनी');
    expect((await notice(english))?.title).toBe('Flood warning');
    const text = JSON.stringify(res.body);
    expect(text).not.toContain(nepali.id);
    expect(text).not.toContain(nepali.identifier);
  });

  it('GEOGRAPHIC RULE: refuses every zone that is not approved and current', async () => {
    const { verifier, admin, approver, zoneId } = await setup();
    const make = async (extra: Record<string, unknown> = {}) =>
      (
        await h.as(verifier).post('/gov/zones', {
          title: 'Another zone',
          hazardType: 'flood',
          severity: 'low',
          geometry: polygon(85.4, 27.8),
          ...extra,
        })
      ).body.data.id as string;

    const draft = await make();
    const pending = await make();
    await h.as(verifier).post(`/gov/zones/${pending}/submit`, { validUntil: inHours(24) });
    const lifted = await approvedZone(h, verifier, approver, { geometry: polygon(85.5, 27.6) });
    await h.as(admin).post(`/gov/zones/${lifted}/lift`, { reason: 'Lifted for the test.' });
    const expired = await approvedZone(h, verifier, approver, { geometry: polygon(85.45, 27.65) });
    await AffectedAreaModel.collection.updateOne(
      { _id: (await AffectedAreaModel.findById(expired))!._id },
      { $set: { validUntil: new Date(Date.now() - 1000) } },
    );

    for (const [label, id] of [
      ['draft', draft],
      ['pending', pending],
      ['lifted', lifted],
      ['expired', expired],
    ] as const) {
      const res = await h.as(admin).post('/gov/alerts', alertBody(id));
      expect(res.status, label).toBe(409);
      expect(['ZONE_NOT_APPROVED', 'ZONE_NOT_ACTIVE']).toContain(res.body.error.code);
    }
    expect(
      (await h.as(admin).post('/gov/alerts', alertBody('0123456789abcdef01234567'))).status,
    ).toBe(404);
    expect(await AlertModel.countDocuments()).toBe(0);
    expect((await h.as(admin).post('/gov/alerts', alertBody(zoneId))).status).toBe(201);
  });

  it('cannot be given coordinates, a radius or a polygon — only a zone id', async () => {
    const { admin, zoneId } = await setup();
    for (const extra of [
      { location: { longitude: 85.3, latitude: 27.7 } },
      { radiusMeters: 5000 },
      { geometry: polygon() },
      { reportId: '0123456789abcdef01234567' },
    ]) {
      expect(
        (await h.as(admin).post('/gov/alerts', alertBody(zoneId, extra))).status,
        JSON.stringify(Object.keys(extra)),
      ).toBe(400);
    }
    expect(
      (await h.as(admin).post('/gov/alerts', { ...alertBody(zoneId), zoneId: undefined })).status,
    ).toBe(400);
  });

  it('needs an explicit confirmation for critical alerts', async () => {
    const { admin, zoneId } = await setup();
    const unconfirmed = await h
      .as(admin)
      .post('/gov/alerts', alertBody(zoneId, { level: 'critical' }));
    expect(unconfirmed.status).toBe(400);
    expect(unconfirmed.body.error.details[0].code).toBe('CONFIRMATION_REQUIRED');
    expect(
      (
        await h
          .as(admin)
          .post('/gov/alerts', alertBody(zoneId, { level: 'critical', confirm: false }))
      ).status,
    ).toBe(400);
    expect(await AlertModel.countDocuments()).toBe(0);
    expect(
      (
        await h
          .as(admin)
          .post('/gov/alerts', alertBody(zoneId, { level: 'critical', confirm: true }))
      ).status,
    ).toBe(201);
  });

  it('is restricted to Government Admins and blocks an immediate duplicate', async () => {
    const { verifier, admin, zoneId } = await setup();
    for (const role of ['police_admin', 'dispatcher', 'citizen'] as const) {
      expect((await h.as(await h.signUp(role)).post('/gov/alerts', alertBody(zoneId))).status).toBe(
        403,
      );
    }
    expect((await h.as(verifier).post('/gov/alerts', alertBody(zoneId))).status).toBe(403);
    expect((await h.as(admin).post('/gov/alerts', alertBody(zoneId))).status).toBe(201);
    const again = await h.as(admin).post('/gov/alerts', alertBody(zoneId));
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('DUPLICATE_ALERT');
  });

  it('validates the expiry against the zone', async () => {
    const { admin, zoneId } = await setup();
    expect(
      (
        await h
          .as(admin)
          .post('/gov/alerts', alertBody(zoneId, { expiresAt: '2020-01-01T00:00:00Z' }))
      ).status,
    ).toBe(400);
    expect(
      (await h.as(admin).post('/gov/alerts', alertBody(zoneId, { expiresAt: inHours(24 * 30) })))
        .status,
    ).toBe(400); // beyond the zone's validity
    const ok = await h.as(admin).post('/gov/alerts', alertBody(zoneId, { expiresAt: inHours(12) }));
    expect(ok.status).toBe(201);
    expect(Math.round((new Date(ok.body.data.expiresAt).getTime() - Date.now()) / 3600_000)).toBe(
      12,
    );
  });

  it('ignores stale positions and withdrawn consent', async () => {
    const { admin, zoneId } = await setup();
    const fresh = await citizenAt(INSIDE);
    const stale = await citizenAt(INSIDE);
    const withdrawn = await citizenAt(INSIDE);
    await UserLocationModel.updateOne(
      { user: stale._id },
      { $set: { capturedAt: new Date(Date.now() - 2 * 3600_000) } },
    );
    expect((await h.as(withdrawn).delete('/me/location')).status).toBe(200);
    await UserModel.updateOne(
      { _id: (await h.signUp('citizen'))._id },
      { $set: { status: 'suspended' } },
    );

    const res = await h.as(admin).post('/gov/alerts', alertBody(zoneId));
    expect(res.body.data.audience.inside).toBe(1);
    expect(await notice(fresh)).toBeTruthy();
    expect(await notice(stale)).toBeNull();
    expect(await notice(withdrawn)).toBeNull();
  });
});

describe('updating and cancelling', () => {
  it('issues an update to everyone already told plus anyone newly inside; the original is never edited', async () => {
    const { admin, zoneId } = await setup();
    const early = await citizenAt(INSIDE);
    const root = (await h.as(admin).post('/gov/alerts', alertBody(zoneId))).body.data.id as string;
    const latecomer = await citizenAt(INSIDE);
    const originalBody = (await AlertModel.findById(root))?.body.en;

    const res = await h.as(admin).post(`/gov/alerts/${root}/update`, {
      body: { en: 'The bridge is closed; use the north road.' },
    });
    expect(res.status).toBe(200);
    expect(res.body.data.history).toHaveLength(1);
    expect(res.body.data.history[0]).toMatchObject({
      kind: 'update',
      relatedAlert: root,
      body: { en: 'The bridge is closed; use the north road.' },
    });
    expect((await AlertModel.findById(root))?.body.en).toBe(originalBody); // immutable
    expect(
      await NotificationModel.countDocuments({ user: early._id, 'related.model': 'Alert' }),
    ).toBe(2);
    expect(
      await NotificationModel.countDocuments({ user: latecomer._id, 'related.model': 'Alert' }),
    ).toBe(1);
    expect((await h.as(admin).get('/gov/alerts')).body.data[0]).toMatchObject({
      id: root,
      updates: 1,
    });
  });

  it('requires confirmation to raise an alert to critical, and a real change', async () => {
    const { admin, zoneId } = await setup();
    const root = (await h.as(admin).post('/gov/alerts', alertBody(zoneId))).body.data.id as string;
    expect((await h.as(admin).post(`/gov/alerts/${root}/update`, {})).status).toBe(400);
    expect(
      (await h.as(admin).post(`/gov/alerts/${root}/update`, { level: 'critical' })).status,
    ).toBe(400);
    expect(
      (await h.as(admin).post(`/gov/alerts/${root}/update`, { level: 'critical', confirm: true }))
        .status,
    ).toBe(200);
  });

  it('cancels with an all-clear: the original becomes cancelled, everyone it reached is told, nothing more can be changed', async () => {
    const { admin, zoneId } = await setup();
    const inside = await citizenAt(INSIDE);
    const root = (
      await h.as(admin).post('/gov/alerts', alertBody(zoneId, { level: 'critical', confirm: true }))
    ).body.data.id as string;

    expect(
      (await h.as(admin).post(`/gov/alerts/${root}/cancel`, { type: 'all_clear', reason: 'no' }))
        .status,
    ).toBe(400);
    const res = await h.as(admin).post(`/gov/alerts/${root}/cancel`, {
      type: 'all_clear',
      reason: 'Water levels have receded below the danger mark.',
    });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      status: 'cancelled',
      cancellation: { type: 'all_clear', by: { name: expect.any(String) } },
    });
    expect(res.body.data.history.at(-1)).toMatchObject({ kind: 'cancellation', level: 'info' });

    const notes = await NotificationModel.find({ user: inside._id, 'related.model': 'Alert' })
      .sort({ createdAt: 1 })
      .lean();
    expect(notes.map((n) => n.type)).toEqual(['alert_critical', 'alert_all_clear']);
    expect(notes[1]?.priority).toBe('normal'); // the all-clear is information, not an alarm
    // The default all-clear is bilingual; this citizen uses Nepali (the default language).
    expect(notes[1]?.title).toBe('खतरा टरेको छ: बाढी चेतावनी');
    expect(
      (await AlertModel.findOne({ kind: 'cancellation', relatedAlert: root }))?.title.en,
    ).toMatch(/^All clear: Flood warning/);

    expect(
      (await h.as(admin).post(`/gov/alerts/${root}/update`, { body: { en: 'Too late to update' } }))
        .body.error.code,
    ).toBe('ALERT_CANCELLED');
    expect(
      (
        await h
          .as(admin)
          .post(`/gov/alerts/${root}/cancel`, { type: 'correction', reason: 'Cancelling twice' })
      ).body.error.code,
    ).toBe('ALERT_CANCELLED');
    expect(await AuditLogModel.countDocuments({ action: 'alert.cancel' })).toBe(1);
  });

  it('sends a correction, and blocks lifting a zone until its alerts are cancelled', async () => {
    const { admin, zoneId } = await setup();
    const root = (await h.as(admin).post('/gov/alerts', alertBody(zoneId))).body.data.id as string;
    const blocked = await h
      .as(admin)
      .post(`/gov/zones/${zoneId}/lift`, { reason: 'Trying to lift early.' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toMatchObject({
      code: 'ZONE_HAS_ACTIVE_ALERTS',
      details: { activeAlerts: 1 },
    });

    const done = await h.as(admin).post(`/gov/alerts/${root}/cancel`, {
      type: 'correction',
      reason: 'Issued for the wrong river.',
      message: { en: 'Please disregard the earlier alert.' },
    });
    expect(done.body.data.history.at(-1).body.en).toBe('Please disregard the earlier alert.');
    expect(
      (
        await h
          .as(admin)
          .post(`/gov/zones/${zoneId}/lift`, { reason: 'Now that alerts are cancelled.' })
      ).status,
    ).toBe(200);
  });

  it('refuses to update an alert whose zone was superseded or lifted, and expired alerts', async () => {
    const { admin, zoneId } = await setup();
    const root = (await h.as(admin).post('/gov/alerts', alertBody(zoneId))).body.data.id as string;
    await AffectedAreaModel.collection.updateOne(
      { _id: (await AffectedAreaModel.findById(zoneId))!._id },
      { $set: { status: 'superseded' } },
    );
    expect(
      (
        await h
          .as(admin)
          .post(`/gov/alerts/${root}/update`, { body: { en: 'Updating after supersede' } })
      ).body.error.code,
    ).toBe('ZONE_NOT_ACTIVE');
    await AlertModel.collection.updateOne(
      { _id: (await AlertModel.findById(root))!._id },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    expect(
      (
        await h
          .as(admin)
          .post(`/gov/alerts/${root}/update`, { body: { en: 'Updating after expiry' } })
      ).body.error.code,
    ).toBe('ALERT_EXPIRED');
    expect((await h.as(admin).get(`/gov/alerts/${root}`)).body.data.status).toBe('expired');
  });
});

describe('alert history', () => {
  it('lists alerts with filters and counts only, for government staff alone', async () => {
    const { verifier, admin, zoneId } = await setup();
    const a = (await h.as(admin).post('/gov/alerts', alertBody(zoneId))).body.data.id as string;
    await h
      .as(admin)
      .post('/gov/alerts', alertBody(zoneId, { title: { en: 'Second alert' }, level: 'info' }));
    await h
      .as(admin)
      .post(`/gov/alerts/${a}/cancel`, { type: 'all_clear', reason: 'Resolved on the ground.' });

    const list = await h.as(verifier).get('/gov/alerts'); // verifiers may read, not issue
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(2);
    expect(list.body.data.map((x: { kind: string }) => x.kind)).toEqual(['alert', 'alert']); // roots only
    expect(
      (await h.as(verifier).get('/gov/alerts?status=cancelled')).body.data.map(
        (x: { id: string }) => x.id,
      ),
    ).toEqual([a]);
    expect((await h.as(verifier).get('/gov/alerts?status=active')).body.data).toHaveLength(1);
    expect((await h.as(verifier).get('/gov/alerts?level=info')).body.data).toHaveLength(1);
    expect(
      (await h.as(verifier).get(`/gov/alerts?zoneId=${zoneId}&limit=1`)).body.meta,
    ).toMatchObject({ count: 1, hasMore: true });
    expect((await h.as(await h.signUp('dispatcher')).get('/gov/alerts')).status).toBe(403);
    expect((await h.as(admin).get('/gov/alerts/0123456789abcdef01234567')).status).toBe(404);
  });

  it('counts how many recipients have read the notification', async () => {
    const { admin, zoneId } = await setup();
    const reader = await citizenAt(INSIDE);
    await citizenAt(INSIDE);
    const root = (await h.as(admin).post('/gov/alerts', alertBody(zoneId))).body.data.id as string;
    const note = await notice(reader);
    await h.as(reader).post(`/notifications/${String(note!._id)}/read`);
    expect((await h.as(admin).get(`/gov/alerts/${root}`)).body.data.delivery).toMatchObject({
      recipients: 2,
      inside: 2,
      read: 1,
    });
  });
});
