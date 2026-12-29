/**
 * What a push notification asks the app to do when it arrives or is tapped.
 *
 * Emergency alerts follow the backend payload (apps/backend/src/modules/push/alertPayload.ts):
 * `data` = { type, alertId, recordId, kind, level, audience, tier, zoneId, expiresAt,
 * deliveryId, notificationId?, hazardType? }. Older/other senders are still understood
 * (`level: critical` without an alertId → the legacy emergency screen). Anything not
 * understood opens the inbox, which re-fetches the truth over REST.
 */

export interface IncomingPush {
  data?: Record<string, unknown>;
  notification?: { title?: string; body?: string };
}

export type Audience = 'inside_zone' | 'outside_zone' | 'not_applicable';
/** How strongly the app should present an alert (mirrors the server's push tier). */
export type AlertTier = 'critical' | 'urgent' | 'standard' | 'all_clear';
export type AlertRecordKind = 'alert' | 'update' | 'cancellation';

export type PushIntent =
  | {
      kind: 'alert';
      /** The original alert (GET /alerts/:id). */
      alertId: string;
      alertKind: AlertRecordKind;
      tier: AlertTier;
      audience: Audience;
      deliveryId?: string;
      notificationId?: string;
      zoneId?: string;
      hazardType?: string;
      expiresAt?: string;
      title?: string;
      body?: string;
    }
  | {
      kind: 'emergency';
      notificationId?: string;
      zoneId?: string;
      title?: string;
      body?: string;
      audience: Audience;
      hazardType?: string;
    }
  | { kind: 'report'; reportKind: 'disaster' | 'police'; reportId: string; notificationId?: string; title?: string; body?: string }
  | { kind: 'inbox'; notificationId?: string; title?: string; body?: string };

const str = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
const OBJECT_ID = /^[a-f0-9]{24}$/i;
const objectId = (value: unknown) => {
  const s = str(value);
  return s && OBJECT_ID.test(s) ? s : undefined;
};

function audienceOf(value: string | undefined): Audience {
  if (value === 'inside_zone' || value === 'inside') return 'inside_zone';
  if (value === 'outside_zone' || value === 'outside') return 'outside_zone';
  return 'not_applicable';
}

const TIERS: readonly AlertTier[] = ['critical', 'urgent', 'standard', 'all_clear'];
const RECORD_KINDS: readonly AlertRecordKind[] = ['alert', 'update', 'cancellation'];

/** Same rule as the server: only people inside the zone get critical/urgent behaviour. */
function tierOf(explicit: string | undefined, alertKind: AlertRecordKind, level: string | undefined, audience: Audience): AlertTier {
  if (alertKind === 'cancellation') return 'all_clear';
  const derived: AlertTier = audience !== 'inside_zone' ? 'standard' : level === 'critical' ? 'critical' : level === 'advisory' ? 'urgent' : 'standard';
  const claimed = TIERS.find((t) => t === explicit);
  // Never let a payload escalate beyond what its audience allows.
  if (!claimed || claimed === 'all_clear') return derived;
  return audience === 'inside_zone' ? claimed : 'standard';
}

export function parsePushIntent(message: IncomingPush): PushIntent {
  const data = message.data ?? {};
  const title = str(message.notification?.title) ?? str(data.title);
  const body = str(message.notification?.body) ?? str(data.body);
  const notificationId = str(data.notificationId);
  const type = str(data.type);
  const level = str(data.level) ?? str(data.priority);
  const common = { ...(notificationId ? { notificationId } : {}), ...(title ? { title } : {}), ...(body ? { body } : {}) };

  const alertId = objectId(data.alertId);
  if (alertId && (type?.startsWith('alert_') || RECORD_KINDS.includes(str(data.kind) as AlertRecordKind))) {
    const alertKind = RECORD_KINDS.find((k) => k === str(data.kind)) ?? (type === 'alert_all_clear' ? 'cancellation' : 'alert');
    const audience = audienceOf(str(data.audience));
    const zoneId = objectId(data.zoneId);
    const deliveryId = objectId(data.deliveryId);
    const hazardType = str(data.hazardType);
    const expiresAt = str(data.expiresAt);
    return {
      kind: 'alert',
      alertId,
      alertKind,
      tier: tierOf(str(data.tier), alertKind, level, audience),
      audience,
      ...common,
      ...(deliveryId ? { deliveryId } : {}),
      ...(zoneId ? { zoneId } : {}),
      ...(hazardType ? { hazardType } : {}),
      ...(expiresAt && !Number.isNaN(Date.parse(expiresAt)) ? { expiresAt } : {}),
    };
  }

  if (type === 'alert_critical' || level === 'critical') {
    const zoneId = objectId(data.zoneId);
    const hazardType = str(data.hazardType);
    return {
      kind: 'emergency',
      ...common,
      ...(zoneId ? { zoneId } : {}),
      ...(hazardType ? { hazardType } : {}),
      audience: audienceOf(str(data.audience)),
    };
  }

  const relatedModel = str(data.relatedModel) ?? str(data.model);
  const relatedId = str(data.relatedId) ?? str(data.reportId);
  const explicitKind = str(data.reportKind);
  const reportKind =
    relatedModel === 'DisasterReport' || explicitKind === 'disaster'
      ? 'disaster'
      : relatedModel === 'PoliceCase' || explicitKind === 'police'
        ? 'police'
        : undefined;
  if (reportKind && relatedId && OBJECT_ID.test(relatedId)) {
    return { kind: 'report', reportKind, reportId: relatedId, ...common };
  }

  return { kind: 'inbox', ...common };
}

/**
 * Whether an arriving alert should take over the screen: only for someone inside the zone,
 * only for a critical/urgent alert or update, and never once it has expired. Everything else
 * (people outside, all-clears) is shown calmly.
 */
export function shouldTakeOver(intent: PushIntent, now: Date = new Date()): boolean {
  if (intent.kind === 'emergency') return true;
  if (intent.kind !== 'alert') return false;
  if (intent.alertKind === 'cancellation' || intent.audience !== 'inside_zone') return false;
  if (intent.tier !== 'critical' && intent.tier !== 'urgent') return false;
  return !intent.expiresAt || Date.parse(intent.expiresAt) > now.getTime();
}
