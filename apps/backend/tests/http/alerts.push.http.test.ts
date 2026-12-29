import { beforeEach, describe, expect, it } from 'vitest';
import { AlertModel } from '../../src/modules/alerts/alert.model.js';
import { AuditLogModel } from '../../src/modules/audit/auditLog.model.js';
import { DeviceTokenModel } from '../../src/modules/notifications/deviceToken.model.js';
import { NotificationModel } from '../../src/modules/notifications/notification.model.js';
import { ANDROID_CHANNELS } from '../../src/modules/push/alertPayload.js';
import { createAlertsService } from '../../src/modules/alerts/alerts.service.js';
import { FakePushSender, RecordingHub, testClock, tokenGone, transient } from '../helpers/fakes.js';
import { createHarness, type TestUser } from '../helpers/harness.js';
import { approvedZone, shareLocation } from '../helpers/govFlows.js';
import { useTestDatabase } from '../helpers/testDatabase.js';

useTestDatabase();
const clock = testClock();
const fcm = new FakePushSender();
const hub = new RecordingHub();
const h = createHarness({}, { pushSender: fcm, realtime: hub, now: clock.now });
const dispatcher = h.ctx.push.dispatcher!;
const alerts = createAlertsService(h.ctx);
// Same database, configured as if Apple had granted the Critical Alerts entitlement.
const entitled = createHarness(
  { push: { iosCriticalAlertsEntitled: true } },
  { pushSender: fcm, realtime: hub },
);
// A second API instance sharing the queue.
const secondInstance = createHarness({}, { pushSender: fcm, now: clock.now }).ctx.push.dispatcher!;

beforeEach(() => {
  clock.set(new Date());
  fcm.reset();
  hub.reset();
});

const INSIDE = [85.32, 27.7] as const;
const OUTSIDE = [85.6, 27.9] as const;
let n = 0;
const token = () => `fcm-token-${String(++n).padStart(4, '0')}-abcdefghijklmnop`;

async function officials() {
  const verifier = await h.signUp('government_verifier');
  const approver = await h.signUp('government_admin');
  const admin = await h.signUp('government_admin');
  const zoneId = await approvedZone(h, verifier, approver);
  return { admin, zoneId };
}
async function device(
  user: TestUser,
  options: {
    platform?: 'android' | 'ios';
    criticalAlerts?: 'granted' | 'denied';
    notifications?: 'granted' | 'denied';
  } = {},
) {
  const fcmToken = token();
  const res = await h.as(user).put('/me/devices', {
    installationId: `install-${fcmToken}`,
    platform: options.platform ?? 'android',
    fcmToken,
    permissions: {
      notifications: options.notifications ?? 'granted',
      ...(options.criticalAlerts ? { criticalAlerts: options.criticalAlerts } : {}),
    },
  });
  if (res.status !== 200) throw new Error(`device failed: ${JSON.stringify(res.body)}`);
  return fcmToken;
}
async function citizen(at: readonly [number, number], district?: string) {
  const user = await h.signUp('citizen');
  await h.as(user).patch('/me', {
    language: 'en',
    ...(district ? { homeArea: { districtCode: district } } : {}),
  });
  await shareLocation(h, user, at[0], at[1]);
  return user;
}
async function issue(
  admin: TestUser,
  zoneId: string,
  extra: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) {
  let req = h.api.post('/api/v1/gov/alerts').set('Authorization', admin.bearer);
  for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
  return req.send({
    zoneId,
    level: 'critical',
    confirm: true,
    title: { en: 'Flood warning' },
    body: { en: 'Move to higher ground now.' },
    instructions: { en: 'Go to the second floor or higher.' },
    areaName: { en: 'Bagmati riverside' },
    informDistrictCodes: ['KTM'],
    ...extra,
  });
}
const pushRows = (filter: Record<string, unknown> = {}) =>
  NotificationModel.find({ channel: 'push', ...filter }).lean();

describe('sending', () => {
  it('pushes once per registered device: critical behaviour inside, informational outside', async () => {
    const { admin, zoneId } = await officials();
    const inside = await citizen(INSIDE);
    const phone = await device(inside);
    const tablet = await device(inside, { platform: 'ios' });
    const outside = await citizen(OUTSIDE, 'KTM');
    const outsidePhone = await device(outside);
    await citizen(INSIDE); // no device: in-app only

    const res = await issue(admin, zoneId);
    expect(res.status).toBe(201);
    expect(await NotificationModel.countDocuments({ channel: 'push', status: 'queued' })).toBe(3);
    expect(fcm.sent).toHaveLength(0); // nothing is sent until the dispatcher runs

    expect(await dispatcher.drain()).toMatchObject({
      claimed: 3,
      sent: 3,
      retrying: 0,
      failed: 0,
      dropped: 0,
    });
    const [android] = fcm.to(phone);
    expect(android?.android).toMatchObject({
      priority: 'high',
      notification: { channelId: ANDROID_CHANNELS.critical, tag: res.body.data.id },
    });
    expect(android?.data).toMatchObject({
      alertId: res.body.data.id,
      audience: 'inside_zone',
      tier: 'critical',
      level: 'critical',
    });
    expect(android?.notification).toEqual({
      title: 'Flood warning',
      body: 'Move to higher ground now.',
    });
    // iOS without Apple's Critical Alerts entitlement: Time Sensitive, not critical.
    expect(fcm.to(tablet)[0]?.apns?.payload?.aps).toMatchObject({
      sound: 'default',
      'interruption-level': 'time-sensitive',
    });
    const [info] = fcm.to(outsidePhone);
    expect(info?.android).toMatchObject({
      priority: 'normal',
      notification: { channelId: ANDROID_CHANNELS.general },
    });
    expect(info?.notification?.title).toBe('Information: Bagmati riverside');
    expect(info?.data).toMatchObject({ audience: 'outside_zone', tier: 'standard' });

    // Each push names its inbox entry and its own delivery row.
    const rows = await pushRows();
    for (const row of rows) {
      expect(row).toMatchObject({
        status: 'sent',
        attempts: 1,
        providerMessageId: expect.stringMatching(/^projects\/test\/messages\//),
      });
      expect(row.claimToken).toBeUndefined();
      const sent = fcm.to((await DeviceTokenModel.findById(row.device))!.fcmToken)[0];
      expect(sent?.data?.deliveryId).toBe(String(row._id));
      expect(sent?.data?.notificationId).toBe(String(row.inboxEntry));
    }

    // Officials see counts, and dashboards were told live.
    const detail = (await h.as(admin).get(`/gov/alerts/${res.body.data.id}`)).body.data;
    expect(detail.delivery).toMatchObject({
      channels: ['in_app', 'push'],
      recipients: 3,
      push: {
        enabled: true,
        messages: 3,
        sent: 3,
        failed: 0,
        reach: { devices: 3, withoutDevice: 1, notificationsDenied: 0 },
      },
    });
    expect(hub.of('alert:changed').map((e) => e.rooms[0])).toEqual(['gov', 'citizens']);
    expect(hub.of('alert:delivery').at(-1)?.payload).toMatchObject({
      alertId: res.body.data.id,
      push: { sent: 3 },
    });
    expect(JSON.stringify(hub.events)).not.toContain(inside.id); // no identities on the wire
  });

  it('uses an iOS Critical Alert only with the entitlement, never for a device that declined', async () => {
    const verifier = await entitled.signUp('government_verifier');
    const approver = await entitled.signUp('government_admin');
    const admin = await entitled.signUp('government_admin');
    const zoneId = await approvedZone(entitled, verifier, approver);
    const optedIn = await entitled.signUp('citizen');
    const notOptedIn = await entitled.signUp('citizen');
    const tokens: string[] = [];
    for (const [user, criticalAlerts] of [
      [optedIn, 'granted'],
      [notOptedIn, 'denied'],
    ] as const) {
      await shareLocation(entitled, user, ...INSIDE);
      const t = token();
      tokens.push(t);
      await entitled.as(user).put('/me/devices', {
        installationId: `i-${t}`,
        platform: 'ios',
        fcmToken: t,
        permissions: { notifications: 'granted', criticalAlerts },
      });
    }
    await entitled.as(admin).post('/gov/alerts', {
      zoneId,
      level: 'critical',
      confirm: true,
      title: { en: 'Flood' },
      body: { en: 'Move up now.' },
    });
    await entitled.ctx.push.dispatcher!.drain();
    expect(fcm.to(tokens[0]!)[0]?.apns?.payload?.aps).toMatchObject({
      sound: { critical: true },
      'interruption-level': 'critical',
    });
    expect(fcm.to(tokens[1]!)[0]?.apns?.payload?.aps).toMatchObject({
      sound: 'default',
      'interruption-level': 'time-sensitive',
    });
    // Coverage is reported honestly to officials.
    const alertId = (await AlertModel.findOne({ kind: 'alert' }))!._id;
    const detail = (await entitled.as(admin).get(`/gov/alerts/${String(alertId)}`)).body.data;
    expect(detail.delivery.push.reach).toMatchObject({ devices: 2, criticalAlertsGranted: 1 });
  });

  it('sends to the device’s CURRENT account only when a phone changes hands', async () => {
    const { admin, zoneId } = await officials();
    const previous = await citizen(INSIDE);
    const shared = token();
    await h.as(previous).put('/me/devices', {
      installationId: 'shared-install-1',
      platform: 'android',
      fcmToken: shared,
    });
    const current = await citizen(INSIDE);
    await h.as(current).put('/me/devices', {
      installationId: 'shared-install-1',
      platform: 'android',
      fcmToken: shared,
    });
    await issue(admin, zoneId);
    await dispatcher.drain();
    expect(fcm.to(shared)).toHaveLength(1);
    expect((await pushRows())[0]?.user).toEqual(current._id);
  });
});

describe('retries and failures', () => {
  it('retries transient FCM errors with backoff, then succeeds', async () => {
    const { admin, zoneId } = await officials();
    const phone = await device(await citizen(INSIDE));
    fcm.failNext(phone, transient(), transient('messaging/internal-error'));
    await issue(admin, zoneId);

    expect(await dispatcher.drain()).toMatchObject({ retrying: 1, sent: 0 });
    let [row] = await pushRows();
    expect(row).toMatchObject({
      status: 'queued',
      attempts: 1,
      lastError: expect.stringContaining('server-unavailable'),
    });
    expect(row!.nextAttemptAt!.getTime()).toBeGreaterThan(clock.now().getTime());
    expect(await dispatcher.drain()).toMatchObject({ claimed: 0 }); // not due yet

    clock.advance(20_000);
    expect(await dispatcher.drain()).toMatchObject({ retrying: 1 });
    clock.advance(40_000);
    expect(await dispatcher.drain()).toMatchObject({ sent: 1 });
    [row] = await pushRows();
    expect(row).toMatchObject({ status: 'sent', attempts: 3 });
    expect(row!.lastError).toBeUndefined();
    expect(fcm.to(phone)).toHaveLength(1);
  });

  it('gives up after PUSH_MAX_ATTEMPTS and reports the failure reason to officials', async () => {
    const { admin, zoneId } = await officials();
    const phone = await device(await citizen(INSIDE));
    fcm.failNext(phone, ...Array.from({ length: 5 }, () => transient()));
    const id = (await issue(admin, zoneId)).body.data.id as string;
    for (let i = 0; i < 5; i++) {
      await dispatcher.drain();
      clock.advance(11 * 60_000);
    }
    expect((await pushRows())[0]).toMatchObject({ status: 'failed', attempts: 5 });
    const push = (await h.as(admin).get(`/gov/alerts/${id}`)).body.data.delivery.push;
    expect(push).toMatchObject({
      failed: 1,
      sent: 0,
      reasons: { 'messaging/server-unavailable': 1 },
    });
  });

  it('retires a dead token at once: its other pending pushes are dropped and it is not used again', async () => {
    const { admin, zoneId } = await officials();
    const user = await citizen(INSIDE);
    const dead = await device(user);
    const alive = await device(user);
    fcm.failNext(dead, tokenGone());
    await issue(admin, zoneId);
    expect(await dispatcher.drain()).toMatchObject({ sent: 1, dropped: 1 });
    const deadDevice = await DeviceTokenModel.findOne({ fcmToken: dead }).lean();
    expect(deadDevice).toMatchObject({ isActive: false, invalidatedAt: expect.any(Date) });
    expect((await pushRows({ device: deadDevice!._id }))[0]).toMatchObject({
      status: 'dropped',
      lastError: expect.stringMatching(/^token_invalid/),
    });

    fcm.reset();
    await issue(admin, zoneId, { title: { en: 'Second flood warning' } });
    await dispatcher.drain();
    expect(fcm.to(dead)).toHaveLength(0);
    expect(fcm.to(alive)).toHaveLength(1);
  });

  it('re-sends rows a crashed dispatcher left claimed, once the claim has lapsed', async () => {
    const { admin, zoneId } = await officials();
    const phone = await device(await citizen(INSIDE));
    await issue(admin, zoneId);
    // Simulate a process that claimed the row and died before sending.
    await NotificationModel.updateMany(
      { channel: 'push' },
      {
        $set: {
          status: 'sending',
          claimToken: 'dead-run',
          claimedUntil: new Date(clock.now().getTime() + 60_000),
        },
      },
    );
    expect(await dispatcher.drain()).toMatchObject({ claimed: 0 });
    clock.advance(61_000);
    expect(await dispatcher.drain()).toMatchObject({ claimed: 1, sent: 1 });
    expect(fcm.to(phone)).toHaveLength(1);
  });

  it('keeps the alert when working out the audience fails, and the sweeper finishes the job', async () => {
    const { admin, zoneId } = await officials();
    const phone = await device(await citizen(INSIDE));
    const original = DeviceTokenModel.find.bind(DeviceTokenModel);
    let broken = true;
    (DeviceTokenModel as { find: unknown }).find = (...args: Parameters<typeof original>) => {
      if (broken) throw new Error('database hiccup');
      return original(...args);
    };
    try {
      const res = await issue(admin, zoneId);
      expect(res.status).toBe(201); // the alert exists and is visible; delivery is retried
      expect(res.body.data.delivery.fanout).toBe('pending');
      expect(h.serverErrors.splice(0).join('')).toContain('alert fan-out failed');
      expect((await h.api.get('/api/v1/alerts/active')).body.data).toHaveLength(1);

      broken = false;
      expect(await alerts.sweep()).toMatchObject({ fanoutsRetried: 0 }); // too soon
      clock.advance(61_000);
      expect(await alerts.sweep()).toMatchObject({ fanoutsRetried: 1 });
      await dispatcher.drain();
      expect(fcm.to(phone)).toHaveLength(1);
      expect((await AlertModel.findById(res.body.data.id))?.fanout).toMatchObject({
        status: 'done',
        attempts: 2,
      });
    } finally {
      (DeviceTokenModel as { find: unknown }).find = original;
    }
  });
});

describe('duplicate prevention', () => {
  it('Idempotency-Key: a retried request returns the alert already issued and alerts nobody twice', async () => {
    const { admin, zoneId } = await officials();
    const phone = await device(await citizen(INSIDE));
    const key = { 'Idempotency-Key': 'issue-7f0d3a7b-9e21' };
    const first = await issue(admin, zoneId, {}, key);
    const again = await issue(admin, zoneId, {}, key);
    expect(first.status).toBe(201);
    expect(again.status).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body.data.id).toBe(first.body.data.id);
    expect(await AlertModel.countDocuments()).toBe(1);
    await dispatcher.drain();
    expect(fcm.to(phone)).toHaveLength(1);
    expect((await issue(admin, zoneId, {}, { 'Idempotency-Key': 'short' })).status).toBe(400);
  });

  it('a re-run fan-out creates no second inbox entry or push', async () => {
    const { admin, zoneId } = await officials();
    const user = await citizen(INSIDE);
    const phone = await device(user);
    const id = (await issue(admin, zoneId)).body.data.id as string;
    await AlertModel.updateOne({ _id: id }, { $set: { 'fanout.status': 'pending' } });
    clock.advance(61_000);
    expect(await alerts.sweep()).toMatchObject({ fanoutsRetried: 1 });
    expect(await NotificationModel.countDocuments({ user: user._id, channel: 'in_app' })).toBe(1);
    expect(await NotificationModel.countDocuments({ user: user._id, channel: 'push' })).toBe(1);
    await dispatcher.drain();
    await dispatcher.drain();
    expect(fcm.to(phone)).toHaveLength(1);
  });

  it('concurrent dispatchers never send the same push twice', async () => {
    const { admin, zoneId } = await officials();
    for (let i = 0; i < 12; i++) await device(await citizen(INSIDE));
    await issue(admin, zoneId);
    const [a, b] = await Promise.all([dispatcher.drain(), secondInstance.drain()]);
    expect(a.sent + b.sent).toBe(12);
    expect(new Set(fcm.sent.map((m) => m.token)).size).toBe(12);
    expect(fcm.sent).toHaveLength(12);
  });
});

describe('updates, cancellation and expiry', () => {
  it('an update replaces the original on the device and stops an unsent original', async () => {
    const { admin, zoneId } = await officials();
    const phone = await device(await citizen(INSIDE));
    const id = (await issue(admin, zoneId)).body.data.id as string;
    // The original has not gone out yet when the update is issued.
    await h
      .as(admin)
      .post(`/gov/alerts/${id}/update`, { body: { en: 'The bridge is closed.' }, confirm: true });
    await dispatcher.drain();
    const sent = fcm.to(phone);
    expect(sent).toHaveLength(1); // only the update; the stale original was not sent after it
    expect(sent[0]?.notification).toEqual({
      title: 'Update: Flood warning',
      body: 'The bridge is closed.',
    });
    expect(sent[0]?.data).toMatchObject({ alertId: id, kind: 'update' });
    expect(sent[0]?.android?.notification?.tag).toBe(id);
    expect(
      (await pushRows({ 'related.id': (await AlertModel.findById(id))!._id }))[0],
    ).toMatchObject({ status: 'dropped', lastError: 'superseded_by_update' });
  });

  it('cancellation: unsent alarms are never sent; the all-clear replaces the alarm on the device', async () => {
    const { admin, zoneId } = await officials();
    const early = await device(await citizen(INSIDE));
    const first = (await issue(admin, zoneId)).body.data.id as string;
    await dispatcher.drain();
    const late = await device(await citizen(INSIDE));
    await h
      .as(admin)
      .post(`/gov/alerts/${first}/update`, { body: { en: 'Still rising.' }, confirm: true });
    // The update to `late` is still queued when the alert is called off.
    await h.as(admin).post(`/gov/alerts/${first}/cancel`, {
      type: 'all_clear',
      reason: 'Water has receded below danger level.',
    });
    await dispatcher.drain();

    expect(fcm.to(late).map((m) => m.data?.kind)).toEqual(['cancellation']);
    expect(fcm.to(early).map((m) => m.data?.kind)).toEqual(['alert', 'cancellation']);
    const clear = fcm.to(early)[1]!;
    expect(clear.android).toMatchObject({
      priority: 'high',
      collapseKey: first,
      notification: { channelId: ANDROID_CHANNELS.general, tag: first },
    });
    expect(clear.notification?.title).toBe('All clear: Flood warning');
    expect(
      await NotificationModel.countDocuments({ channel: 'push', lastError: 'alert_cancelled' }),
    ).toBeGreaterThan(0);
    expect(hub.of('alert:changed').at(-1)?.payload).toMatchObject({
      alertId: first,
      kind: 'cancellation',
      status: 'cancelled',
    });
  });

  it('expiry: nothing is delivered late; dashboards and apps are told; the record is audited once', async () => {
    const { admin, zoneId } = await officials();
    const phone = await device(await citizen(INSIDE));
    const expiresAt = new Date(clock.now().getTime() + 3600_000);
    const id = (await issue(admin, zoneId, { expiresAt: expiresAt.toISOString() })).body.data
      .id as string;
    fcm.failNext(phone, transient());
    await dispatcher.drain(); // first attempt fails; retry pending

    clock.set(new Date(expiresAt.getTime() + 1000));
    expect(await alerts.sweep()).toMatchObject({ expired: 1 });
    expect(await alerts.sweep()).toMatchObject({ expired: 0 }); // processed once
    await dispatcher.drain();
    expect(fcm.to(phone)).toHaveLength(0);
    expect((await pushRows())[0]).toMatchObject({ status: 'dropped', lastError: 'alert_expired' });
    expect(hub.of('alert:changed').at(-1)?.payload).toMatchObject({
      alertId: id,
      kind: 'expired',
      status: 'expired',
    });
    expect(await AuditLogModel.countDocuments({ action: 'alert.expire' })).toBe(1);
    expect((await h.api.get('/api/v1/alerts/active')).body.data).toHaveLength(0);
    expect((await h.api.get(`/api/v1/alerts/${id}`)).body.data.status).toBe('expired');
  });

  it('the dispatcher itself refuses to send an alert past its expiry, even if the sweeper has not run', async () => {
    const { admin, zoneId } = await officials();
    const phone = await device(await citizen(INSIDE));
    const expiresAt = new Date(clock.now().getTime() + 3600_000);
    await issue(admin, zoneId, { expiresAt: expiresAt.toISOString() });
    clock.set(new Date(expiresAt.getTime() + 1));
    expect(await dispatcher.drain()).toMatchObject({ dropped: 1, sent: 0 });
    expect(fcm.to(phone)).toHaveLength(0);
  });
});

describe('receipts', () => {
  it('records arrival and opening, marks the inbox entry read, and only for the device’s owner', async () => {
    const { admin, zoneId } = await officials();
    const user = await citizen(INSIDE);
    await device(user);
    const id = (await issue(admin, zoneId)).body.data.id as string;
    await dispatcher.drain();
    const [row] = await pushRows();
    const stranger = await h.signUp('citizen');
    expect(
      (
        await h
          .as(stranger)
          .post(`/notifications/deliveries/${String(row!._id)}/receipt`, { event: 'opened' })
      ).status,
    ).toBe(404);
    expect(
      (
        await h
          .as(user)
          .post(`/notifications/deliveries/${String(row!.inboxEntry)}/receipt`, { event: 'opened' })
      ).status,
    ).toBe(404); // inbox entries are not deliveries

    expect(
      (
        await h
          .as(user)
          .post(`/notifications/deliveries/${String(row!._id)}/receipt`, { event: 'received' })
      ).status,
    ).toBe(200);
    expect(
      (
        await h
          .as(user)
          .post(`/notifications/deliveries/${String(row!._id)}/receipt`, { event: 'opened' })
      ).status,
    ).toBe(200);
    expect(await NotificationModel.findById(row!._id).lean()).toMatchObject({
      status: 'delivered',
      deliveredAt: expect.any(Date),
      openedAt: expect.any(Date),
    });
    expect((await NotificationModel.findById(row!.inboxEntry).lean())?.readAt).toBeInstanceOf(Date);
    const push = (await h.as(admin).get(`/gov/alerts/${id}`)).body.data.delivery.push;
    expect(push).toMatchObject({ sent: 0, delivered: 1, opened: 1 });
  });
});

describe('public alert API (the in-app fallback)', () => {
  it('shows current wording, area and instructions, but nothing internal', async () => {
    const { admin, zoneId } = await officials();
    const id = (await issue(admin, zoneId)).body.data.id as string;
    const update = await h.as(admin).post(`/gov/alerts/${id}/update`, {
      instructions: { en: 'Use the north road.' },
      confirm: true,
    });
    const updateId = update.body.data.history[0].id as string;

    const active = (await h.api.get('/api/v1/alerts/active')).body.data;
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({
      id,
      status: 'active',
      level: 'critical',
      areaName: { en: 'Bagmati riverside' },
      title: { en: 'Flood warning' },
      instructions: { en: 'Use the north road.' },
      zone: { id: zoneId, hazardType: 'flood' },
      updates: [{ id: updateId }],
    });
    for (const secret of ['issuedBy', 'audience', 'informDistrictCodes', 'delivery', admin.id]) {
      expect(JSON.stringify(active)).not.toContain(secret);
    }
    // Either id resolves to the same alert (pushes carry both).
    expect((await h.api.get(`/api/v1/alerts/${updateId}`)).body.data.id).toBe(id);

    await h.as(admin).post(`/gov/alerts/${id}/cancel`, {
      type: 'correction',
      reason: 'Wrong zone selected by mistake.',
    });
    const cancelled = (await h.api.get(`/api/v1/alerts/${id}`)).body.data;
    expect(cancelled).toMatchObject({
      status: 'cancelled',
      cancellation: { type: 'correction', title: { en: 'Correction: Flood warning' } },
    });
    expect(JSON.stringify(cancelled)).not.toContain('Wrong zone selected'); // the internal reason stays internal
    expect((await h.api.get('/api/v1/alerts/active')).body.data).toHaveLength(0);
    expect((await h.api.get('/api/v1/alerts/0123456789abcdef01234567')).status).toBe(404);
  });
});
