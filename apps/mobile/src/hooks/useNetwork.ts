import NetInfo from '@react-native-community/netinfo';
import { useEffect, useState } from 'react';

/**
 * `false` only when the device is known to be offline. Unknown (`null`) counts as online so we
 * never block someone from trying to send a report because a reachability probe is slow.
 */
export function useIsOnline(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(
    () =>
      NetInfo.addEventListener((state) => {
        setOnline(state.isConnected !== false);
      }),
    [],
  );
  return online;
}
