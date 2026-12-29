import { parsePushIntent } from './pushPayload';

const ZONE = '64b7f0c2a1b2c3d4e5f60718';
const REPORT = '64b7f0c2a1b2c3d4e5f60719';

describe('push payloads', () => {
  it('opens the emergency warning for critical alerts (architecture §7.6 payload)', () => {
    expect(parsePushIntent({ notification: { title: 'Flood warning', body: 'Move to higher ground' }, data: { level: 'critical', zoneId: ZONE, audience: 'inside_zone', alertId: 'a1' } })).toEqual({
      kind: 'emergency',
      title: 'Flood warning',
      body: 'Move to higher ground',
      zoneId: ZONE,
      audience: 'inside_zone',
    });
  });

  it('accepts the inbox DTO spelling too, and ignores a malformed zone id', () => {
    const intent = parsePushIntent({ data: { type: 'alert_critical', priority: 'critical', zoneId: 'not-an-id', notificationId: 'n1', audience: 'weird' } });
    expect(intent).toEqual({ kind: 'emergency', notificationId: 'n1', audience: 'not_applicable' });
  });

  it('opens the related report', () => {
    expect(parsePushIntent({ data: { relatedModel: 'PoliceCase', relatedId: REPORT } })).toMatchObject({ kind: 'report', reportKind: 'police', reportId: REPORT });
    expect(parsePushIntent({ data: { reportKind: 'disaster', reportId: REPORT } })).toMatchObject({ kind: 'report', reportKind: 'disaster' });
  });

  it('falls back to the inbox for anything it does not understand', () => {
    expect(parsePushIntent({ data: { relatedModel: 'PoliceCase', relatedId: '../../etc' } })).toEqual({ kind: 'inbox' });
    expect(parsePushIntent({})).toEqual({ kind: 'inbox' });
  });
});
