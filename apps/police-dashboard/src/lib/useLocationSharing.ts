import { useEffect, useRef, useState } from 'react';
import { distanceMeters, type LngLat } from './geo';

export type SharingState = 'off' | 'requesting' | 'sharing' | 'denied' | 'unavailable' | 'error';

/** Send a new position at most this often, unless the officer has moved further than MIN_MOVE_M. */
export const MIN_INTERVAL_MS = 15_000;
export const MIN_MOVE_M = 25;
/** Keep the server's copy fresh even when standing still (the dashboard flags > 5 min as stale). */
export const HEARTBEAT_MS = 60_000;

/** Pure throttle rule, exported for tests. */
export function shouldSend(last: { at: number; point: LngLat } | null, now: number, point: LngLat): boolean {
  if (!last) return true;
  const elapsed = now - last.at;
  if (elapsed >= HEARTBEAT_MS) return true;
  return elapsed >= MIN_INTERVAL_MS && distanceMeters(last.point, point) >= MIN_MOVE_M;
}

/**
 * Shares the officer's device position while `enabled` (the officer switched sharing on AND is
 * on duty). The browser asks for permission the first time: that prompt plus the explicit
 * switch is the officer's consent. Nothing is sent when disabled, and the watch is cleared.
 */
export function useLocationSharing(enabled: boolean, send: (p: { longitude: number; latitude: number; accuracyMeters?: number }) => Promise<unknown>) {
  const [state, setState] = useState<SharingState>('off');
  const [lastSentAt, setLastSentAt] = useState<number | null>(null);
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const last = useRef<{ at: number; point: LngLat } | null>(null);
  const sendRef = useRef(send);
  sendRef.current = send;

  useEffect(() => {
    if (!enabled) {
      setState('off');
      last.current = null;
      return;
    }
    if (!('geolocation' in navigator)) {
      setState('unavailable');
      return;
    }
    setState('requesting');
    const geo = navigator.geolocation;
    const id = geo.watchPosition(
      (pos) => {
        setState('sharing');
        setAccuracy(pos.coords.accuracy);
        const point: LngLat = [pos.coords.longitude, pos.coords.latitude];
        const now = Date.now();
        if (!shouldSend(last.current, now, point)) return;
        last.current = { at: now, point };
        void sendRef
          .current({ longitude: point[0], latitude: point[1], accuracyMeters: Math.min(100_000, Math.round(pos.coords.accuracy)) })
          .then(() => setLastSentAt(Date.now()))
          .catch(() => setState('error'));
      },
      (err) => setState(err.code === err.PERMISSION_DENIED ? 'denied' : 'error'),
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 },
    );
    // A stationary device may stop firing; re-send the last fix so the dispatcher does not see it as stale.
    const heartbeat = setInterval(() => {
      const prev = last.current;
      if (!prev || Date.now() - prev.at < HEARTBEAT_MS) return;
      last.current = { at: Date.now(), point: prev.point };
      void sendRef.current({ longitude: prev.point[0], latitude: prev.point[1] }).then(() => setLastSentAt(Date.now())).catch(() => setState('error'));
    }, HEARTBEAT_MS / 4);
    return () => {
      geo.clearWatch(id);
      clearInterval(heartbeat);
    };
  }, [enabled]);

  return { state, lastSentAt, accuracy };
}
