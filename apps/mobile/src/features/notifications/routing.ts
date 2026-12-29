import type { AppNotification } from '@/api';
import type { RootStackParamList } from '@/navigation/types';

type Destination = { [K in keyof RootStackParamList]: { name: K; params: RootStackParamList[K] } }[keyof RootStackParamList];

/** Where tapping an inbox entry leads. Critical alerts open the emergency warning screen. */
export function destinationFor(notification: AppNotification): Destination | null {
  if (notification.type === 'alert_critical' || notification.priority === 'critical') {
    const audience = notification.audience === 'inside_zone' || notification.audience === 'outside_zone' ? notification.audience : 'not_applicable';
    return {
      name: 'EmergencyWarning',
      params: {
        notificationId: notification.id,
        title: notification.title,
        body: notification.body,
        audience,
        ...(notification.related?.model === 'AffectedArea' ? { zoneId: notification.related.id } : {}),
      },
    };
  }
  const related = notification.related;
  if (related?.model === 'DisasterReport') return { name: 'ReportDetail', params: { kind: 'disaster', id: related.id } };
  if (related?.model === 'PoliceCase') return { name: 'ReportDetail', params: { kind: 'police', id: related.id } };
  if (related?.model === 'AffectedArea') return { name: 'EmergencyWarning', params: { notificationId: notification.id, zoneId: related.id, title: notification.title, body: notification.body, audience: 'not_applicable' } };
  return null;
}
