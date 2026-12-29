import { createNavigationContainerRef } from '@react-navigation/native';
import type { RootStackParamList } from './types';

/**
 * Lets code outside screens (push notification taps) navigate. Navigation requested before the
 * navigator is ready — e.g. the app was launched by tapping a notification — is queued.
 */
export const navigationRef = createNavigationContainerRef<RootStackParamList>();

type Pending = () => void;
let pending: Pending | null = null;

export function navigateWhenReady(action: Pending): void {
  if (navigationRef.isReady()) action();
  else pending = action;
}

export function flushPendingNavigation(): void {
  if (pending && navigationRef.isReady()) {
    const action = pending;
    pending = null;
    action();
  }
}
