import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import { api } from '@/api';
import { queryKeys } from '@/app/queryClient';
import { useAuth } from '@/auth/AuthProvider';
import { useToast } from '@/components';
import { env } from '@/config/env';
import { useI18n } from '@/i18n';
import { navigateWhenReady, navigationRef } from '@/navigation/navigationRef';
import { prefs } from '@/utils/storage';
import { ALERT_CHECK_MIN_INTERVAL_MS, findUnseenAlertHere } from '../alerts/activeAlertCheck';
import { devicePermissionValue, getLocationPermission } from '../location/locationService';
import { parsePushIntent, shouldTakeOver, type IncomingPush, type PushIntent } from './pushPayload';
import { pushService, type PushPermission } from './pushService';

/**
 * Connects Firebase Cloud Messaging to the app once someone is signed in:
 *  - asks for notification permission once (onboarding page 3 explains why);
 *  - registers this installation's FCM token with the backend (PUT /me/devices), together
 *    with a permission snapshot the backend uses to report alert coverage honestly;
 *  - re-registers when Firebase rotates the token or permissions change in Settings;
 *  - routes notifications: foreground → in-app (inside the zone + critical/urgent → full-screen
 *    warning; otherwise a calm toast), tapped in background or from a cold start → the related
 *    screen; sends best-effort delivery receipts;
 *  - on open/resume, checks alerts in force against the phone's position in case a push never
 *    arrived (see activeAlertCheck.ts).
 */

interface PushValue {
  permission: PushPermission | null;
  requestPermission: () => Promise<void>;
}

const PushContext = createContext<PushValue>({ permission: null, requestPermission: () => Promise.resolve() });

const toBackend = (permission: PushPermission) => (permission === 'granted' ? 'granted' : permission === 'denied' ? 'denied' : 'not_determined');

let initialNotificationHandled = false;

/** Best effort: feeds the officials' delivery figures; failure changes nothing for the person. */
function sendReceipt(intent: PushIntent, event: 'received' | 'opened'): void {
  if (intent.kind === 'alert' && intent.deliveryId) void api.notifications.receipt(intent.deliveryId, event).catch(() => undefined);
}

export function openPushIntent(intent: PushIntent): void {
  navigateWhenReady(() => {
    switch (intent.kind) {
      case 'alert':
        navigationRef.navigate('EmergencyWarning', {
          alertId: intent.alertId,
          tier: intent.tier,
          audience: intent.audience,
          ...(intent.deliveryId ? { deliveryId: intent.deliveryId } : {}),
          ...(intent.notificationId ? { notificationId: intent.notificationId } : {}),
          ...(intent.zoneId ? { zoneId: intent.zoneId } : {}),
          ...(intent.title ? { title: intent.title } : {}),
          ...(intent.body ? { body: intent.body } : {}),
          ...(intent.hazardType ? { hazardType: intent.hazardType } : {}),
        });
        break;
      case 'emergency':
        navigationRef.navigate('EmergencyWarning', {
          audience: intent.audience,
          ...(intent.notificationId ? { notificationId: intent.notificationId } : {}),
          ...(intent.zoneId ? { zoneId: intent.zoneId } : {}),
          ...(intent.title ? { title: intent.title } : {}),
          ...(intent.body ? { body: intent.body } : {}),
          ...(intent.hazardType ? { hazardType: intent.hazardType } : {}),
        });
        break;
      case 'report':
        navigationRef.navigate('ReportDetail', { kind: intent.reportKind, id: intent.reportId });
        break;
      case 'inbox':
        navigationRef.navigate('Main', { screen: 'Alerts' });
        break;
    }
  });
}

export function PushProvider({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const { t, language } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [permission, setPermission] = useState<PushPermission | null>(null);
  const permissionRef = useRef<PushPermission | null>(null);
  useEffect(() => {
    permissionRef.current = permission;
  }, [permission]);
  const signedIn = status === 'signedIn';

  const registerDevice = useCallback(
    async (token?: string) => {
      const fcmToken = token ?? (await pushService.token());
      if (!fcmToken) return;
      const [installationId, location, current] = await Promise.all([
        prefs.installationId(),
        getLocationPermission().catch(() => null),
        pushService.permission(true),
      ]);
      await api.profile
        .registerDevice({
          installationId,
          platform: Platform.OS === 'ios' ? 'ios' : 'android',
          fcmToken,
          appVersion: env.appVersion,
          osVersion: String(Platform.Version).slice(0, 30),
          locale: language,
          permissions: {
            ...(current !== 'unavailable' ? { notifications: toBackend(current) } : {}),
            location: location ? devicePermissionValue(location) : 'none',
          },
        })
        .catch(() => undefined); // retried on next app start / token refresh / permission change
    },
    [language],
  );

  const handleForeground = useCallback(
    (message: IncomingPush) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications });
      void queryClient.invalidateQueries({ queryKey: queryKeys.reports });
      const intent = parsePushIntent(message);
      if (intent.kind === 'alert') {
        sendReceipt(intent, 'received');
        // An open warning screen picks up the update or the all-clear at once.
        void queryClient.invalidateQueries({ queryKey: ['alerts'] });
      }
      // In the foreground the OS shows no notification on Android (and may stay silent on
      // iOS), so someone inside the zone gets the full-screen in-app warning instead.
      if (shouldTakeOver(intent)) {
        sendReceipt(intent, 'opened');
        openPushIntent(intent);
        return;
      }
      const title = intent.title ?? t('notifications.title');
      const allClear = intent.kind === 'alert' && intent.alertKind === 'cancellation';
      toast.show(allClear ? title : t('notifications.foreground', { title }), {
        tone: allClear ? 'success' : 'info',
        action: { label: t('notifications.open'), onPress: () => openPushIntent(intent) },
      });
    },
    [queryClient, t, toast],
  );

  // Permission + registration after sign-in.
  useEffect(() => {
    if (!signedIn) return;
    let active = true;
    void (async () => {
      const asked = await prefs.hasAskedPush();
      let current = await pushService.permission(asked);
      if (current === 'undetermined' && !asked) {
        await prefs.setAskedPush();
        current = await pushService.request();
      }
      if (!active) return;
      setPermission(current);
      // Registered even when notifications are denied: the server records that this device
      // cannot be reached, so officials see honest coverage numbers.
      if (current !== 'unavailable') await registerDevice();
    })();
    return () => {
      active = false;
    };
  }, [signedIn, registerDevice]);

  // Messages and token rotation.
  useEffect(() => {
    if (!signedIn) return;
    const unsubscribe = pushService.subscribe({
      onForeground: handleForeground,
      onOpened: (message) => {
        const intent = parsePushIntent(message);
        sendReceipt(intent, 'opened');
        openPushIntent(intent);
      },
      onToken: (token) => void registerDevice(token),
    });
    if (!initialNotificationHandled) {
      initialNotificationHandled = true;
      void pushService.initialNotification().then((message) => {
        if (!message) return;
        const intent = parsePushIntent(message);
        sendReceipt(intent, 'opened');
        openPushIntent(intent);
      });
    }
    return unsubscribe;
  }, [signedIn, handleForeground, registerDevice]);

  // Back from Settings: pick up permission changes and tell the server.
  useEffect(() => {
    if (!signedIn) return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      void queryClient.invalidateQueries({ queryKey: queryKeys.unreadCount });
      void pushService.permission(true).then((next) => {
        if (next !== permissionRef.current) {
          setPermission(next);
          if (next !== 'unavailable') void registerDevice();
        }
      });
    });
    return () => subscription.remove();
  }, [signedIn, registerDevice, queryClient]);

  // Fallback for pushes that never arrived: on open and on every return to the foreground
  // (at most every 2 minutes), check alerts in force against where the phone is now.
  const lastAlertCheck = useRef(0);
  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    const check = () => {
      if (Date.now() - lastAlertCheck.current < ALERT_CHECK_MIN_INTERVAL_MS) return;
      lastAlertCheck.current = Date.now();
      void findUnseenAlertHere()
        .then((found) => {
          if (!found || cancelled) return;
          // Already on an alert screen: do not stack another on top of it.
          if (navigationRef.isReady() && navigationRef.getCurrentRoute()?.name === 'EmergencyWarning') return;
          void prefs.markAlertSeen(found.seenKey);
          openPushIntent({ kind: 'alert', alertId: found.alert.id, alertKind: 'alert', tier: found.tier, audience: 'inside_zone', zoneId: found.alert.zone.id });
        })
        .catch(() => undefined); // offline: the next resume tries again
    };
    check();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') check();
    });
    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [signedIn]);

  const requestPermission = useCallback(async () => {
    await prefs.setAskedPush();
    const next = await pushService.request();
    setPermission(next);
    if (next !== 'unavailable') await registerDevice();
  }, [registerDevice]);

  // Nothing is known about push for a signed-out person (and a previous value must not leak).
  const visiblePermission = signedIn ? permission : null;
  const value = useMemo(() => ({ permission: visiblePermission, requestPermission }), [visiblePermission, requestPermission]);
  return <PushContext.Provider value={value}>{children}</PushContext.Provider>;
}

export const usePush = (): PushValue => useContext(PushContext);
