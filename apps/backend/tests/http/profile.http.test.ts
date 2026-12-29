import { describe, expect, it } from 'vitest';
import { DeviceTokenModel } from '../../src/modules/notifications/deviceToken.model.js';
import { UserModel } from '../../src/modules/users/user.model.js';
import { createHarness } from '../helpers/harness.js';
import { useTestDatabase } from '../helpers/testDatabase.js';

useTestDatabase();
const h = createHarness();

const device = (overrides: Record<string, unknown> = {}) => ({
  installationId: 'install-aaaa-0001',
  platform: 'android',
  fcmToken: `fcm-${'a'.repeat(40)}`,
  appVersion: '1.0.0',
  ...overrides,
});

describe('GET/PATCH /me', () => {
  it('returns the caller’s own profile only', async () => {
    const user = await h.signUp('citizen', { displayName: 'Sita Gurung' });
    const other = await h.signUp('citizen');
    const res = await h.as(user).get('/me');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      id: user.id,
      role: 'citizen',
      displayName: 'Sita Gurung',
      phone: user.identifier,
    });
    expect(JSON.stringify(res.body)).not.toContain(other.identifier);
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|mfa|failedLoginCount/);
  });

  it('updates name, language and home area', async () => {
    const user = await h.signUp('citizen');
    const res = await h.as(user).patch('/me', {
      displayName: 'Sita G.',
      language: 'en',
      homeArea: { districtCode: 'KTM', municipalityCode: 'KTM-10' },
    });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      displayName: 'Sita G.',
      language: 'en',
      homeArea: { districtCode: 'KTM', municipalityCode: 'KTM-10' },
    });
    expect((await UserModel.findById(user._id))?.displayName).toBe('Sita G.');
  });

  it('cannot change role, phone, e-mail, status or anything else sensitive', async () => {
    const user = await h.signUp('citizen');
    for (const forbidden of [
      { role: 'government_admin' },
      { phone: '9800000000' },
      { email: 'x@y.np' },
      { status: 'active' },
      { mustChangePassword: false },
      { pseudonym: 'Citizen-X' },
    ]) {
      const res = await h.as(user).patch('/me', forbidden);
      expect(res.status, JSON.stringify(forbidden)).toBe(400);
    }
    expect((await UserModel.findById(user._id))?.role).toBe('citizen');
  });

  it('rejects an empty update and invalid values', async () => {
    const user = await h.signUp('citizen');
    expect((await h.as(user).patch('/me', {})).status).toBe(400);
    expect((await h.as(user).patch('/me', { language: 'fr' })).status).toBe(400);
    expect((await h.as(user).patch('/me', { displayName: 'x' })).status).toBe(400);
  });
});

describe('device (FCM token) registration', () => {
  it('registers a device, never returns the token, and is idempotent per installation', async () => {
    const user = await h.signUp('citizen');
    const first = await h.as(user).put(
      '/me/devices',
      device({
        permissions: {
          notifications: 'granted',
          criticalAlerts: 'denied',
          location: 'when_in_use',
          batteryOptimized: true,
        },
      }),
    );
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({
      installationId: 'install-aaaa-0001',
      platform: 'android',
      isActive: true,
      permissions: {
        notifications: 'granted',
        criticalAlerts: 'denied',
        location: 'when_in_use',
        batteryOptimized: true,
      },
    });
    expect(JSON.stringify(first.body)).not.toContain('fcm-');

    const refreshed = await h
      .as(user)
      .put(
        '/me/devices',
        device({ fcmToken: `fcm-${'b'.repeat(40)}`, permissions: { criticalAlerts: 'granted' } }),
      );
    expect(refreshed.status).toBe(200);
    const rows = await DeviceTokenModel.find({ user: user._id });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.fcmToken).toBe(`fcm-${'b'.repeat(40)}`);
    expect(rows[0]?.permissions).toMatchObject({
      notifications: 'granted',
      criticalAlerts: 'granted',
      location: 'when_in_use',
    }); // untouched fields kept
  });

  it('moves a token to the new account when a phone changes hands', async () => {
    const a = await h.signUp('citizen');
    const b = await h.signUp('citizen');
    await h.as(a).put('/me/devices', device());
    const res = await h.as(b).put('/me/devices', device({ installationId: 'install-bbbb-0002' }));
    expect(res.status).toBe(200);
    expect(await DeviceTokenModel.countDocuments({ user: a._id })).toBe(0); // A no longer receives B's notifications
    expect(await DeviceTokenModel.countDocuments({ user: b._id })).toBe(1);
    expect(await DeviceTokenModel.countDocuments({ fcmToken: `fcm-${'a'.repeat(40)}` })).toBe(1);
  });

  it('validates input and lists only the caller’s devices', async () => {
    const a = await h.signUp('citizen');
    const b = await h.signUp('citizen');
    expect((await h.as(a).put('/me/devices', device({ platform: 'windows' }))).status).toBe(400);
    expect((await h.as(a).put('/me/devices', device({ fcmToken: 'short' }))).status).toBe(400);
    expect((await h.as(a).put('/me/devices', device({ isActive: false }))).status).toBe(400);
    await h.as(a).put('/me/devices', device());
    await h
      .as(b)
      .put(
        '/me/devices',
        device({ installationId: 'install-bbbb-0002', fcmToken: `fcm-${'c'.repeat(40)}` }),
      );
    const list = await h.as(a).get('/me/devices');
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0].installationId).toBe('install-aaaa-0001');
  });

  it('keeps at most 10 live devices per account, retiring the oldest', async () => {
    const user = await h.signUp('citizen');
    for (let i = 0; i < 12; i++) {
      await h.as(user).put(
        '/me/devices',
        device({
          installationId: `install-${String(i).padStart(4, '0')}-xx`,
          fcmToken: `fcm-${String(i).padStart(2, '0')}${'z'.repeat(40)}`,
        }),
      );
    }
    expect(await DeviceTokenModel.countDocuments({ user: user._id, isActive: true })).toBe(10);
  });

  it('removes a device, and cannot remove someone else’s', async () => {
    const a = await h.signUp('citizen');
    const b = await h.signUp('citizen');
    await h.as(a).put('/me/devices', device());
    expect((await h.as(b).delete('/me/devices/install-aaaa-0001')).status).toBe(404);
    expect((await h.as(a).delete('/me/devices/install-aaaa-0001')).status).toBe(200);
    expect(await DeviceTokenModel.countDocuments({ user: a._id })).toBe(0);
  });

  it('is available to staff as well', async () => {
    const dispatcher = await h.signUp('dispatcher');
    expect((await h.as(dispatcher).put('/me/devices', device())).status).toBe(200);
  });
});
