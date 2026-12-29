import type { TokenMessage } from 'firebase-admin/messaging';

/**
 * FCM payloads for emergency alerts (docs/ARCHITECTURE.md §7.6, §7.9).
 *
 * WHAT THIS CAN AND CANNOT DO. Push is best effort on both platforms:
 *  - Android: the notification CHANNEL decides sound and Do-Not-Disturb behaviour. The app
 *    creates the channels below on first launch; afterwards only the user can change them. The
 *    critical channel plays on the alarm stream where the OEM honours that, and can bypass
 *    Do Not Disturb only if the user allowed it. Nothing here can force a sound.
 *  - iOS: a sound in silent mode / Do Not Disturb / Focus needs a Critical Alert, which needs an
 *    Apple-granted entitlement AND the user's opt-in. Without both we send Time Sensitive,
 *    which can break through Focus but stays silent when the phone is muted.
 * So the payload asks for the strongest behaviour the device can honour, and the app shows an
 * in-app warning as the fallback. Nobody may claim that a siren will always play.
 *
 * Every alert record is sent as `notification` + `data`, so the OS shows it even when the
 * app is not running; `data` lets the app open the right screen and fetch the current state.
 */

/** Android channel ids. MUST match apps/mobile/plugins/withAlertChannels.js. Versioned because a channel's sound cannot be changed after creation. */
export const ANDROID_CHANNELS = {
  /** Life-threatening alert, recipient inside the zone: max importance, alarm audio, may bypass DND if the user allows. */
  critical: 'safealert_critical_v1',
  /** Advisory inside the zone: high importance, default sound. */
  urgent: 'safealert_urgent_v1',
  /** Everything else: informational notices, all-clears, report updates. */
  general: 'safealert_general_v1',
} as const;

export type PushTier = 'critical' | 'urgent' | 'standard' | 'all_clear';

export interface AlertPushInput {
  token: string;
  platform: 'android' | 'ios';
  /** The device's own report of the iOS Critical Alerts / Android DND-override permission. */
  criticalAlertsPermission: 'granted' | 'denied' | 'not_determined';
  /** Whether the shipped iOS build carries Apple's Critical Alerts entitlement (config). */
  iosCriticalAlertsEntitled: boolean;
  record: {
    id: string;
    /** The original alert: updates and the cancellation replace its notification on the device. */
    rootId: string;
    kind: 'alert' | 'update' | 'cancellation';
    level: 'critical' | 'advisory' | 'info';
    issuedAt: Date;
    expiresAt: Date;
    zoneId: string;
    hazardType?: string;
  };
  audience: 'inside_zone' | 'outside_zone';
  title: string;
  body: string;
  notificationType: string;
  /** In-app inbox entry, so the app can mark it read when the push is opened. */
  inboxEntryId?: string;
  /** This push row, so the app can send a receipt. */
  deliveryId: string;
  now: Date;
}

/** Which behaviour a recipient gets. Only people INSIDE the zone ever get critical or urgent. */
export function pushTier(
  kind: AlertPushInput['record']['kind'],
  level: AlertPushInput['record']['level'],
  audience: AlertPushInput['audience'],
): PushTier {
  if (kind === 'cancellation') return 'all_clear';
  if (audience !== 'inside_zone') return 'standard';
  if (level === 'critical') return 'critical';
  if (level === 'advisory') return 'urgent';
  return 'standard';
}

const VIBRATION_PATTERN = [0, 1000, 500, 1000, 500, 1000];

/**
 * Builds the message, or returns null when the alert has already expired (an expired alert
 * must never arrive late and alarm someone).
 */
export function buildAlertPush(input: AlertPushInput): TokenMessage | null {
  const ttlMs = input.record.expiresAt.getTime() - input.now.getTime();
  if (ttlMs <= 0) return null;

  const tier = pushTier(input.record.kind, input.record.level, input.audience);
  const inside = input.audience === 'inside_zone';
  // High priority wakes a device in Doze. FCM may deprioritise apps whose high-priority messages
  // do not show a notification, so it is reserved for messages that always show one AND matter
  // now: alerts inside the zone, and the all-clear that replaces them.
  const androidHigh = tier === 'critical' || tier === 'urgent' || (tier === 'all_clear' && inside);
  const channelId =
    tier === 'critical'
      ? ANDROID_CHANNELS.critical
      : tier === 'urgent'
        ? ANDROID_CHANNELS.urgent
        : ANDROID_CHANNELS.general;

  // iOS delivers a critical-flagged push as an ORDINARY alert when the person has not allowed
  // Critical Alerts, so asking is harmless; and the app often cannot read that setting back
  // (it reports `not_determined`). So: ask whenever the build is entitled and the device has
  // not said no. Without the entitlement iOS would reject the flag, so it is never set.
  const iosCritical =
    tier === 'critical' &&
    input.iosCriticalAlertsEntitled &&
    input.criticalAlertsPermission !== 'denied';
  const interruptionLevel = iosCritical
    ? 'critical'
    : tier === 'critical' || tier === 'urgent'
      ? 'time-sensitive'
      : 'active';

  const data: Record<string, string> = {
    type: input.notificationType,
    alertId: input.record.rootId,
    recordId: input.record.id,
    kind: input.record.kind,
    level: input.record.level,
    audience: input.audience,
    tier,
    zoneId: input.record.zoneId,
    expiresAt: input.record.expiresAt.toISOString(),
    deliveryId: input.deliveryId,
    ...(input.inboxEntryId ? { notificationId: input.inboxEntryId } : {}),
    ...(input.record.hazardType ? { hazardType: input.record.hazardType } : {}),
  };

  return {
    token: input.token,
    notification: { title: input.title, body: input.body },
    data,
    android: {
      priority: androidHigh ? 'high' : 'normal',
      ttl: ttlMs,
      // Updates and the all-clear replace the original rather than piling up.
      collapseKey: input.record.rootId,
      notification: {
        channelId,
        tag: input.record.rootId,
        // `priority`/vibration/sound below only matter before Android 8; from 8 on the channel rules.
        priority: tier === 'critical' ? 'max' : androidHigh ? 'high' : 'default',
        visibility: 'public',
        defaultSound: true,
        ...(tier === 'critical'
          ? { defaultVibrateTimings: false, vibrateTimingsMillis: VIBRATION_PATTERN, sticky: true }
          : {}),
        eventTimestamp: input.record.issuedAt,
      },
    },
    apns: {
      headers: {
        'apns-push-type': 'alert',
        // 5 lets iOS batch delivery to save power: fine for information, not for danger.
        'apns-priority': androidHigh ? '10' : '5',
        'apns-expiration': String(Math.floor(input.record.expiresAt.getTime() / 1000)),
        'apns-collapse-id': input.record.rootId,
      },
      payload: {
        aps: {
          alert: { title: input.title, body: input.body },
          // Sounds through silent mode / Focus ONLY with the entitlement AND the person's opt-in.
          sound: iosCritical ? { critical: true, name: 'default', volume: 1.0 } : 'default',
          threadId: `alert-${input.record.rootId}`,
          'interruption-level': interruptionLevel,
          'relevance-score': tier === 'critical' ? 1 : tier === 'urgent' ? 0.8 : 0.4,
        },
      },
    },
  };
}
