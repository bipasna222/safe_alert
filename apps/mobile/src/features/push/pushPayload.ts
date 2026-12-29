/**
 * What a push notification asks the app to do when it arrives or is tapped.
 *
 * The backend does not send pushes yet (notifications.service.ts: "Actual push delivery through
 * FCM is a later chunk"). This parser follows the payload design in docs/ARCHITECTURE.md §7.6
 * (`data`: alertId, level, audience, zoneId, kind) and the inbox DTO (type, priority, related),
 * and accepts both spellings so it keeps working whichever the sender uses. Anything it does not
 * understand opens the inbox, which re-fetches the truth over REST.
 */

export interface IncomingPush {
  data?: Record<string, unknown>;
  notification?: { title?: string; body?: string };
}

export type Audience = 'inside_zone' | 'outside_zone' | 'not_applicable';

export type PushIntent =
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

function audienceOf(value: string | undefined): Audience {
  if (value === 'inside_zone' || value === 'inside') return 'inside_zone';
  if (value === 'outside_zone' || value === 'outside') return 'outside_zone';
  return 'not_applicable';
}

export function parsePushIntent(message: IncomingPush): PushIntent {
  const data = message.data ?? {};
  const title = str(message.notification?.title) ?? str(data.title);
  const body = str(message.notification?.body) ?? str(data.body);
  const notificationId = str(data.notificationId);
  const type = str(data.type);
  const level = str(data.level) ?? str(data.priority);
  const common = { ...(notificationId ? { notificationId } : {}), ...(title ? { title } : {}), ...(body ? { body } : {}) };

  if (type === 'alert_critical' || level === 'critical') {
    const zoneId = str(data.zoneId);
    const hazardType = str(data.hazardType);
    return {
      kind: 'emergency',
      ...common,
      ...(zoneId && OBJECT_ID.test(zoneId) ? { zoneId } : {}),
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
