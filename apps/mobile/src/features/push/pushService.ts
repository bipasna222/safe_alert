import { PermissionsAndroid, Platform } from 'react-native';
import { getApp } from '@react-native-firebase/app';
import {
  AuthorizationStatus,
  deleteToken,
  getInitialNotification,
  getMessaging,
  getToken,
  hasPermission,
  onMessage,
  onNotificationOpenedApp,
  onTokenRefresh,
  requestPermission,
  setBackgroundMessageHandler,
} from '@react-native-firebase/messaging';
import { env } from '@/config/env';
import type { IncomingPush } from './pushPayload';

/**
 * Firebase Cloud Messaging, through React Native Firebase.
 *
 * Push is optional at runtime: a build without the Firebase config files (see app.config.ts)
 * reports `unavailable` and the app keeps working with the in-app inbox, which is the source
 * of truth anyway (docs/ARCHITECTURE.md: "REST is the source of truth").
 *
 * Note: RNFB 27 marks the FCM *token* APIs deprecated in favour of Firebase Installation ID
 * registration. The SafeAlert backend stores FCM registration tokens (`PUT /me/devices`), so
 * the token APIs are used; they keep working while Installation-ID messaging is not enabled.
 */

export type PushPermission = 'granted' | 'denied' | 'undetermined' | 'unavailable';

type Messaging = ReturnType<typeof getMessaging>;

let cached: Messaging | null | undefined;
function messaging(): Messaging | null {
  if (cached !== undefined) return cached;
  if (!env.firebaseConfigured) return (cached = null);
  try {
    cached = getMessaging(getApp());
  } catch {
    cached = null; // native module missing or Firebase not initialised
  }
  return cached;
}

const needsAndroidRuntimePermission = () => Platform.OS === 'android' && Number(Platform.Version) >= 33;

function fromStatus(status: number): PushPermission {
  if (status === AuthorizationStatus.AUTHORIZED || status === AuthorizationStatus.PROVISIONAL || status === AuthorizationStatus.EPHEMERAL) return 'granted';
  if (status === AuthorizationStatus.NOT_DETERMINED) return 'undetermined';
  return 'denied';
}

export const pushService = {
  isAvailable: (): boolean => messaging() !== null,

  async permission(askedBefore: boolean): Promise<PushPermission> {
    const m = messaging();
    if (!m) return 'unavailable';
    try {
      const status = fromStatus(await hasPermission(m));
      // Android 13+ reports "denied" before the first prompt; we know whether we asked.
      if (status === 'denied' && needsAndroidRuntimePermission() && !askedBefore) return 'undetermined';
      return status;
    } catch {
      return 'unavailable';
    }
  },

  async request(): Promise<PushPermission> {
    const m = messaging();
    if (!m) return 'unavailable';
    try {
      if (needsAndroidRuntimePermission()) {
        const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
        return result === PermissionsAndroid.RESULTS.GRANTED ? 'granted' : 'denied';
      }
      // Critical Alerts (sound through silent mode / Focus) need Apple's special entitlement;
      // asking without it is pointless, so it is requested only in builds that have it. The
      // person can still decline, and iOS then delivers alerts as ordinary notifications.
      return fromStatus(
        await requestPermission(m, { alert: true, badge: true, sound: true, ...(env.iosCriticalAlerts ? { criticalAlert: true } : {}) }),
      );
    } catch {
      return 'denied';
    }
  },

  async token(): Promise<string | null> {
    const m = messaging();
    if (!m) return null;
    try {
      return await getToken(m);
    } catch {
      return null;
    }
  },

  /** Invalidates this device's token so no further pushes arrive, even if the server was unreachable at sign-out. */
  async deleteToken(): Promise<void> {
    const m = messaging();
    if (!m) return;
    await deleteToken(m).catch(() => undefined);
  },

  async initialNotification(): Promise<IncomingPush | null> {
    const m = messaging();
    if (!m) return null;
    return getInitialNotification(m).catch(() => null);
  },

  subscribe(handlers: { onForeground: (message: IncomingPush) => void; onOpened: (message: IncomingPush) => void; onToken: (token: string) => void }): () => void {
    const m = messaging();
    if (!m) return () => undefined;
    const unsubscribers = [
      onMessage(m, handlers.onForeground),
      onNotificationOpenedApp(m, handlers.onOpened),
      onTokenRefresh(m, handlers.onToken),
    ];
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  },
};

/**
 * Must run at startup, outside React (index.ts). Notification messages are shown by the OS when
 * the app is in the background; nothing has to run here, but registering a handler keeps data
 * messages from being dropped with a warning. The inbox is re-fetched when the app opens.
 */
export function registerBackgroundPushHandler(): void {
  const m = messaging();
  if (!m) return;
  setBackgroundMessageHandler(m, () => Promise.resolve());
}
