import { notification } from '@/test/fixtures';
import { destinationFor } from './routing';

describe('notification routing', () => {
  it('critical alerts open the full-screen warning, with the zone when there is one', () => {
    const n = notification({ type: 'alert_critical', priority: 'critical', audience: 'inside_zone', title: 'Flood', related: { model: 'AffectedArea', id: 'z1' } });
    expect(destinationFor(n)).toEqual({ name: 'EmergencyWarning', params: { notificationId: n.id, title: 'Flood', body: n.body, audience: 'inside_zone', zoneId: 'z1' } });
  });

  it('report updates open the report', () => {
    expect(destinationFor(notification({ related: { model: 'DisasterReport', id: 'r1' } }))).toEqual({ name: 'ReportDetail', params: { kind: 'disaster', id: 'r1' } });
    expect(destinationFor(notification({ type: 'case_update', related: { model: 'PoliceCase', id: 'c1' } }))).toEqual({ name: 'ReportDetail', params: { kind: 'police', id: 'c1' } });
  });

  it('a plain notice has nowhere to go', () => {
    expect(destinationFor(notification({ type: 'system' }))).toBeNull();
  });
});
