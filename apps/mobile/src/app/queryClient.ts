import NetInfo from '@react-native-community/netinfo';
import { focusManager, onlineManager, QueryClient } from '@tanstack/react-query';
import { AppState, Platform } from 'react-native';
import { isRetryable } from '@/api/errors';

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Retry network/5xx failures (the API client already retried once at the HTTP level).
        retry: (failureCount, error) => failureCount < 2 && isRetryable(error),
        retryDelay: (attempt) => Math.min(10_000, 1000 * 2 ** attempt),
        staleTime: 30_000,
        gcTime: 10 * 60_000,
      },
      mutations: { retry: false },
    },
  });
}

/** React Query's online/focus signals, from NetInfo and AppState. Call once at startup. */
export function wireQueryLifecycle(): () => void {
  onlineManager.setEventListener((setOnline) =>
    NetInfo.addEventListener((state) => setOnline(state.isConnected !== false)),
  );
  const subscription = AppState.addEventListener('change', (status) => {
    if (Platform.OS !== 'web') focusManager.setFocused(status === 'active');
  });
  return () => subscription.remove();
}

export const queryKeys = {
  me: ['me'] as const,
  reports: ['reports'] as const,
  reportList: (kind: 'disaster' | 'police') => ['reports', 'list', kind] as const,
  reportDetail: (kind: 'disaster' | 'police', id: string) => ['reports', 'detail', kind, id] as const,
  notifications: ['notifications'] as const,
  notificationList: ['notifications', 'list'] as const,
  unreadCount: ['notifications', 'unread'] as const,
  zonesAt: (lat: number, lng: number) => ['zones', 'at', lat.toFixed(3), lng.toFixed(3)] as const,
  zonesActive: ['zones', 'active'] as const,
  zone: (id: string) => ['zones', 'one', id] as const,
  alertsActive: ['alerts', 'active'] as const,
  alert: (id: string) => ['alerts', 'one', id] as const,
};
