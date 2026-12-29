import { describe, expect, it } from 'vitest';
import { DeviceTokenModel } from '../../src/modules/notifications/deviceToken.model.js';
import { NotificationModel } from '../../src/modules/notifications/notification.model.js';
import { createApprovedArea, createCitizen } from '../helpers/factories.js';
import { useTestDatabase } from '../helpers/testDatabase.js';

useTestDatabase();

const token = (suffix: string) => `fcm-token-${suffix}-${'x'.repeat(30)}`;

describe('DeviceToken', () => {
  it('records capabilities with safe defaults', async () => {
    const user = await createCitizen();
    const device = await DeviceTokenModel.create({
      user: user._id,
      platform: 'android',
      fcmToken: token('a'),
      installationId: 'install-0001',
    });
    expect(device.permissions).toMatchObject({
      notifications: 'not_determined',
      criticalAlerts: 'not_determined',
      location: 'none',
    });
    expect(device.isActive).toBe(true);
  });

  it('keeps FCM tokens globally unique and one row per installation per user', async () => {
    const a = await createCitizen();
    const b = await createCitizen();
    await DeviceTokenModel.create({
      user: a._id,
      platform: 'ios',
      fcmToken: token('shared'),
      installationId: 'install-a',
    });
    await expect(
      DeviceTokenModel.create({
        user: b._id,
        platform: 'ios',
        fcmToken: token('shared'),
        installationId: 'install-b',
      }),
    ).rejects.toMatchObject({ code: 11000 });
    await expect(
      DeviceTokenModel.create({
        user: a._id,
        platform: 'ios',
        fcmToken: token('new'),
        installationId: 'install-a',
      }),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it('deactivates invalidated tokens', async () => {
    const user = await createCitizen();
    const device = await DeviceTokenModel.create({
      user: user._id,
      platform: 'android',
      fcmToken: token('dead'),
      installationId: 'install-0002',
    });
    device.invalidatedAt = new Date();
    await device.save();
    expect(device.isActive).toBe(false);
  });
});

describe('Notification', () => {
  it('reserves critical priority for users inside an approved zone', async () => {
    const user = await createCitizen();
    const { area } = await createApprovedArea();
    const base = {
      user: user._id,
      type: 'alert_critical' as const,
      title: 'Flood warning',
      body: 'Move to higher ground',
      related: { model: 'AffectedArea' as const, id: area._id },
    };

    await expect(
      NotificationModel.create({ ...base, priority: 'critical', audience: 'outside_zone' }),
    ).rejects.toThrow(/reserved for users inside/);
    await expect(
      NotificationModel.create({ ...base, priority: 'critical', audience: 'inside_zone' }),
    ).resolves.toBeDefined();
    await expect(
      NotificationModel.create({
        ...base,
        type: 'alert_info',
        priority: 'normal',
        audience: 'outside_zone',
      }),
    ).resolves.toBeDefined();
  });

  it('requires an audience and a zone reference on alert notifications, and forbids audience elsewhere', async () => {
    const user = await createCitizen();
    await expect(
      NotificationModel.create({ user: user._id, type: 'alert_info', title: 't', body: 'b' }),
    ).rejects.toThrow(/inside or outside/);
    await expect(
      NotificationModel.create({
        user: user._id,
        type: 'report_status',
        title: 't',
        body: 'b',
        audience: 'inside_zone',
      }),
    ).rejects.toThrow(/only to alert/);
  });

  it('de-duplicates fan-out retries by dedupeKey', async () => {
    const user = await createCitizen();
    const doc = {
      user: user._id,
      type: 'report_status' as const,
      title: 'Report received',
      body: 'Thank you',
      dedupeKey: 'report:1:device:1',
    };
    await NotificationModel.create(doc);
    await expect(NotificationModel.create(doc)).rejects.toMatchObject({ code: 11000 });
  });

  it('declares a TTL index for optional expiry', async () => {
    const indexes = await NotificationModel.collection.indexes();
    expect(indexes.find((index) => index.key.expiresAt === 1)?.expireAfterSeconds).toBe(0);
  });
});
