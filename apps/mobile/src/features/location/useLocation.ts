import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  getCurrentFix,
  getLocationPermission,
  LocationError,
  requestLocationPermission,
  type DeviceFix,
  type LocationFailure,
  type LocationPermission,
} from './locationService';

const readPermission = () => getLocationPermission().catch((): LocationPermission => ({ state: 'denied', approximate: false }));

/** Permission state that re-checks when the app returns from Settings. */
export function useLocationPermission() {
  const [permission, setPermission] = useState<LocationPermission | null>(null);

  const refresh = useCallback(async () => {
    const next = await readPermission();
    setPermission(next);
    return next;
  }, []);

  const request = useCallback(async () => {
    const next = await requestLocationPermission().catch((): LocationPermission => ({ state: 'denied', approximate: false }));
    setPermission(next);
    return next;
  }, []);

  useEffect(() => {
    let active = true;
    const sync = () =>
      void readPermission().then((next) => {
        if (active) setPermission(next);
      });
    sync();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') sync();
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  return { permission, refresh, request };
}

export type FixState =
  | { status: 'idle' }
  | { status: 'locating'; previous?: DeviceFix }
  | { status: 'ready'; fix: DeviceFix }
  | { status: 'error'; reason: LocationFailure; previous?: DeviceFix };

/** The reporter's current position, fetched on demand. */
export function useDeviceFix() {
  const [state, setState] = useState<FixState>({ status: 'idle' });
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const locate = useCallback(async (): Promise<DeviceFix | null> => {
    setState((current) => ({ status: 'locating', ...(current.status === 'ready' ? { previous: current.fix } : {}) }));
    try {
      const fix = await getCurrentFix();
      if (mounted.current) setState({ status: 'ready', fix });
      return fix;
    } catch (error) {
      const reason: LocationFailure = error instanceof LocationError ? error.reason : 'unavailable';
      if (mounted.current) setState((current) => ({ status: 'error', reason, ...('previous' in current && current.previous ? { previous: current.previous } : {}) }));
      return null;
    }
  }, []);

  const fix = state.status === 'ready' ? state.fix : state.status !== 'idle' ? state.previous : undefined;
  return { state, fix, locate };
}
