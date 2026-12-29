import { describe, expect, it } from 'vitest';
import {
  ANDROID_CHANNELS,
  buildAlertPush,
  pushTier,
  type AlertPushInput,
} from '../../src/modules/push/alertPayload.js';
import { backoffMs } from '../../src/modules/push/push.dispatcher.js';
import { classifyPushError } from '../../src/modules/push/push.sender.js';
import { containsPoint, densifyForQuery, type PolygonalGeometry } from '../../src/utils/geo.js';

const now = new Date('2026-12-29T10:00:00Z');
const base = (
  over: Partial<AlertPushInput> = {},
  record: Partial<AlertPushInput['record']> = {},
): AlertPushInput => ({
  token: 'token-abcdefghijklmnopqrstuvwxyz',
  platform: 'android',
  criticalAlertsPermission: 'not_determined',
  iosCriticalAlertsEntitled: false,
  record: {
    id: 'rec1',
    rootId: 'root1',
    kind: 'alert',
    level: 'critical',
    issuedAt: now,
    expiresAt: new Date(now.getTime() + 3600_000),
    zoneId: 'zone1',
    hazardType: 'flood',
    ...record,
  },
  audience: 'inside_zone',
  title: 'Flood warning',
  body: 'Move to higher ground now.',
  notificationType: 'alert_critical',
  inboxEntryId: 'inbox1',
  deliveryId: 'delivery1',
  now,
  ...over,
});

describe('pushTier', () => {
  it('gives critical/urgent behaviour ONLY to people inside the zone', () => {
    expect(pushTier('alert', 'critical', 'inside_zone')).toBe('critical');
    expect(pushTier('update', 'critical', 'inside_zone')).toBe('critical');
    expect(pushTier('alert', 'advisory', 'inside_zone')).toBe('urgent');
    expect(pushTier('alert', 'info', 'inside_zone')).toBe('standard');
    for (const level of ['critical', 'advisory', 'info'] as const) {
      expect(pushTier('alert', level, 'outside_zone')).toBe('standard');
    }
    expect(pushTier('cancellation', 'info', 'inside_zone')).toBe('all_clear');
  });
});

describe('buildAlertPush', () => {
  it('inside + critical: high priority, the alarm channel, replaces earlier versions, carries what the app needs', () => {
    const m = buildAlertPush(base())!;
    expect(m.notification).toEqual({ title: 'Flood warning', body: 'Move to higher ground now.' });
    expect(m.android).toMatchObject({
      priority: 'high',
      ttl: 3600_000,
      collapseKey: 'root1',
      notification: {
        channelId: ANDROID_CHANNELS.critical,
        tag: 'root1',
        priority: 'max',
        visibility: 'public',
        sticky: true,
      },
    });
    expect(m.data).toEqual({
      type: 'alert_critical',
      alertId: 'root1',
      recordId: 'rec1',
      kind: 'alert',
      level: 'critical',
      audience: 'inside_zone',
      tier: 'critical',
      zoneId: 'zone1',
      expiresAt: '2026-12-29T11:00:00.000Z',
      deliveryId: 'delivery1',
      notificationId: 'inbox1',
      hazardType: 'flood',
    });
    // FCM data values must all be strings.
    for (const value of Object.values(m.data ?? {})) expect(typeof value).toBe('string');
  });

  it('outside the zone: ordinary priority, general channel, no alarm, no Focus break-through', () => {
    const m = buildAlertPush(base({ audience: 'outside_zone' }))!;
    expect(m.android).toMatchObject({
      priority: 'normal',
      notification: { channelId: ANDROID_CHANNELS.general, priority: 'default' },
    });
    expect(m.android?.notification).not.toHaveProperty('sticky');
    expect(m.apns?.headers?.['apns-priority']).toBe('5');
    expect(m.apns?.payload?.aps).toMatchObject({
      sound: 'default',
      'interruption-level': 'active',
    });
    expect(m.data?.tier).toBe('standard');
  });

  it('iOS: asks for a CRITICAL sound only with Apple’s entitlement, and never against a device that said no', () => {
    const cases = [
      { entitled: false, permission: 'granted', critical: false },
      { entitled: true, permission: 'denied', critical: false },
      // Unknown (the app cannot read the setting): iOS plays it as an ordinary alert if not allowed.
      { entitled: true, permission: 'not_determined', critical: true },
      { entitled: true, permission: 'granted', critical: true },
    ] as const;
    for (const c of cases) {
      const aps = buildAlertPush(
        base({
          platform: 'ios',
          iosCriticalAlertsEntitled: c.entitled,
          criticalAlertsPermission: c.permission,
        }),
      )!.apns!.payload!.aps;
      if (c.critical) {
        expect(aps.sound).toEqual({ critical: true, name: 'default', volume: 1 });
        expect(aps['interruption-level']).toBe('critical');
      } else {
        // Time Sensitive: breaks through Focus, but does NOT sound in silent mode.
        expect(aps.sound).toBe('default');
        expect(aps['interruption-level']).toBe('time-sensitive');
      }
    }
    // Never critical for someone outside, whatever the device allows.
    const outside = buildAlertPush(
      base({
        platform: 'ios',
        audience: 'outside_zone',
        iosCriticalAlertsEntitled: true,
        criticalAlertsPermission: 'granted',
      }),
    )!.apns!.payload!.aps;
    expect(outside.sound).toBe('default');
    expect(outside['interruption-level']).toBe('active');
  });

  it('APNs headers: immediate priority, expiry, and the same collapse id as the original', () => {
    const headers = buildAlertPush(base())!.apns!.headers!;
    expect(headers).toEqual({
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'apns-expiration': String(Math.floor(new Date('2026-12-29T11:00:00Z').getTime() / 1000)),
      'apns-collapse-id': 'root1',
    });
  });

  it('advisory inside: urgent channel; the all-clear replaces the alarm promptly for people inside', () => {
    expect(buildAlertPush(base({}, { level: 'advisory' }))!.android).toMatchObject({
      priority: 'high',
      notification: { channelId: ANDROID_CHANNELS.urgent },
    });
    const clear = buildAlertPush(
      base(
        { notificationType: 'alert_all_clear' },
        { kind: 'cancellation', level: 'info', id: 'rec9' },
      ),
    )!;
    expect(clear.android).toMatchObject({
      priority: 'high',
      collapseKey: 'root1',
      notification: { channelId: ANDROID_CHANNELS.general, tag: 'root1' },
    });
    expect(clear.apns?.payload?.aps['interruption-level']).toBe('active');
    expect(
      buildAlertPush(base({ audience: 'outside_zone' }, { kind: 'cancellation', level: 'info' }))!
        .android?.priority,
    ).toBe('normal');
  });

  it('never builds a push for an alert that has already expired', () => {
    expect(buildAlertPush(base({}, { expiresAt: now }))).toBeNull();
    expect(buildAlertPush(base({}, { expiresAt: new Date(now.getTime() - 1) }))).toBeNull();
    expect(buildAlertPush(base({}, { expiresAt: new Date(now.getTime() + 1) }))?.android?.ttl).toBe(
      1,
    );
  });
});

describe('classifyPushError', () => {
  it('retires dead tokens, retries transient errors, gives up on malformed messages', () => {
    expect(
      classifyPushError({ code: 'messaging/registration-token-not-registered' }),
    ).toMatchObject({ tokenInvalid: true, retryable: false });
    expect(classifyPushError({ code: 'messaging/invalid-registration-token' })).toMatchObject({
      tokenInvalid: true,
    });
    expect(classifyPushError({ code: 'messaging/sender-id-mismatch' })).toMatchObject({
      tokenInvalid: true,
    });
    for (const code of [
      'messaging/server-unavailable',
      'messaging/internal-error',
      'messaging/quota-exceeded',
      'messaging/third-party-auth-error',
    ]) {
      expect(classifyPushError({ code }), code).toMatchObject({
        retryable: true,
        tokenInvalid: false,
      });
    }
    expect(classifyPushError({ code: 'messaging/invalid-argument' })).toMatchObject({
      retryable: false,
      tokenInvalid: false,
    });
    // Unknown problems are retried: giving up on an emergency alert needs a known reason.
    expect(classifyPushError(undefined)).toMatchObject({
      code: 'unknown',
      retryable: true,
      tokenInvalid: false,
    });
  });
});

describe('backoffMs', () => {
  it('doubles from ~15 s, is capped at ~10 min, and is jittered ±20 %', () => {
    expect(backoffMs(1, () => 0.5)).toBe(15_000);
    expect(backoffMs(2, () => 0.5)).toBe(30_000);
    expect(backoffMs(4, () => 0.5)).toBe(120_000);
    expect(backoffMs(20, () => 0.5)).toBe(600_000);
    expect(backoffMs(1, () => 0)).toBe(12_000);
    expect(backoffMs(1, () => 1)).toBe(18_000);
  });
});

describe('densifyForQuery', () => {
  const square: PolygonalGeometry = {
    type: 'Polygon',
    coordinates: [
      [
        [84, 27],
        [86, 27],
        [86, 28],
        [84, 28],
        [84, 27],
      ],
    ],
  };
  const edges = (ring: number[][]) =>
    ring
      .slice(1)
      .map((p, i) => Math.max(Math.abs(p[0]! - ring[i]![0]!), Math.abs(p[1]! - ring[i]![1]!)));

  it('splits long edges into ≤ 0.01° pieces along the drawn straight line and keeps the ring closed', () => {
    const ring = (densifyForQuery(square).coordinates as number[][][])[0]!;
    expect(Math.max(...edges(ring))).toBeLessThanOrEqual(0.01 + 1e-12);
    expect(ring[0]).toEqual([84, 27]);
    expect(ring.at(-1)).toEqual([84, 27]);
    // Every original vertex survives; intermediate points lie on the straight edge.
    for (const vertex of square.coordinates[0] as number[][]) expect(ring).toContainEqual(vertex);
    expect(ring.filter((p) => p[1] === 27).every((p) => p[0]! >= 84 && p[0]! <= 86)).toBe(true);
    expect(ring.length).toBe(600 + 1); // 200 + 100 + 200 + 100 pieces
  });

  it('leaves short edges alone and handles holes and MultiPolygons', () => {
    const small: PolygonalGeometry = {
      type: 'Polygon',
      coordinates: [
        [
          [85.3, 27.7],
          [85.305, 27.7],
          [85.305, 27.705],
          [85.3, 27.7],
        ],
      ],
    };
    expect(densifyForQuery(small)).toEqual(small);
    const multi: PolygonalGeometry = {
      type: 'MultiPolygon',
      coordinates: [
        square.coordinates as number[][][],
        [
          [
            [85, 29],
            [85.05, 29],
            [85.05, 29.05],
            [85, 29],
          ],
        ],
      ] as never,
    };
    const out = densifyForQuery(multi);
    expect(out.type).toBe('MultiPolygon');
    expect((out.coordinates as number[][][][]).map((p) => p[0]!.length)).toEqual([601, 16]);
  });

  it('caps the pieces per edge so a malformed input cannot explode the query', () => {
    const ring = (densifyForQuery(square, 0.000001, 50).coordinates as number[][][])[0]!;
    expect(ring.length).toBe(4 * 50 + 1);
  });
});

describe('containsPoint (zone as drawn)', () => {
  const sq: PolygonalGeometry = { type: 'Polygon', coordinates: [[[85.3, 27.68], [85.34, 27.68], [85.34, 27.72], [85.3, 27.72], [85.3, 27.68]]] };
  const holed: PolygonalGeometry = {
    type: 'Polygon',
    coordinates: [
      [[85.3, 27.68], [85.34, 27.68], [85.34, 27.72], [85.3, 27.72], [85.3, 27.68]],
      [[85.315, 27.695], [85.315, 27.705], [85.325, 27.705], [85.325, 27.695], [85.315, 27.695]],
    ],
  };
  it('includes the interior, every edge and every vertex; excludes the outside', () => {
    expect(containsPoint(sq, [85.32, 27.7])).toBe(true);
    for (const p of [[85.3, 27.7], [85.34, 27.7], [85.32, 27.68], [85.32, 27.72], [85.3, 27.68], [85.34, 27.72]] as [number, number][]) {
      expect(containsPoint(sq, p), JSON.stringify(p)).toBe(true);
    }
    for (const p of [[85.29999, 27.7], [85.34001, 27.7], [85.32, 27.67999], [85.32, 27.72001], [86, 28]] as [number, number][]) {
      expect(containsPoint(sq, p), JSON.stringify(p)).toBe(false);
    }
  });
  it('excludes a hole’s interior but not its edge, and handles MultiPolygons', () => {
    expect(containsPoint(holed, [85.32, 27.7])).toBe(false);
    expect(containsPoint(holed, [85.315, 27.7])).toBe(true);
    expect(containsPoint(holed, [85.305, 27.7])).toBe(true);
    const multi: PolygonalGeometry = {
      type: 'MultiPolygon',
      coordinates: [[[[85, 27], [85.1, 27], [85.1, 27.1], [85, 27]]], [[[86, 28], [86.1, 28], [86.1, 28.1], [86, 28]]]] as never,
    };
    expect(containsPoint(multi, [86.09, 28.01])).toBe(true);
    expect(containsPoint(multi, [85.5, 27.5])).toBe(false);
  });
});
