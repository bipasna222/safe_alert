import type { Server } from 'socket.io';

/**
 * Server → client realtime events (docs/ARCHITECTURE.md §5).
 *
 * REST stays the source of truth: events are small "something changed" signals so a dashboard
 * re-fetches, never the only copy of information. A client that was disconnected recovers with
 * an ordinary REST call. No event carries a citizen's identity or position.
 */
export const NAMESPACES = ['citizen', 'government', 'police'] as const;
export type Namespace = (typeof NAMESPACES)[number];

/** Rooms. `gov` = every government staff socket; `citizens` = every citizen socket. */
export const rooms = {
  gov: 'gov',
  citizens: 'citizens',
  user: (id: string) => `user:${id}`,
  /** Dispatchers and police admins of the station (the people allowed to see officer positions). */
  stationCommand: (id: string) => `station:${id}:command`,
};

export interface AlertChangedEvent {
  alertId: string;
  recordId: string;
  kind: 'alert' | 'update' | 'cancellation' | 'expired';
  level: 'critical' | 'advisory' | 'info';
  status: 'active' | 'cancelled' | 'expired';
  zoneId: string;
  expiresAt: string;
}

export interface AlertDeliveryEvent {
  alertId: string;
  push: { queued: number; sent: number; delivered: number; failed: number; dropped: number };
}

export interface OfficerLocationEvent {
  officerId: string;
  location: { type: 'Point'; coordinates: [number, number] };
  accuracyMeters?: number;
  locationAt: string;
}

export interface OfficerDutyEvent {
  officerId: string;
  dutyStatus: 'on_duty' | 'off_duty' | 'on_leave';
}

export interface ServerEvents {
  'alert:changed': AlertChangedEvent;
  'alert:delivery': AlertDeliveryEvent;
  'officer:location': OfficerLocationEvent;
  'officer:duty': OfficerDutyEvent;
}

export interface RealtimeHub {
  emit<E extends keyof ServerEvents>(
    namespace: Namespace,
    room: string | string[],
    event: E,
    payload: ServerEvents[E],
  ): void;
  attach(io: Server): void;
}

/** Emits through Socket.IO once attached; before that (tests, scripts) events are dropped. */
export function createRealtimeHub(): RealtimeHub {
  let io: Server | null = null;
  return {
    emit(namespace, room, event, payload) {
      if (!io) return;
      const targets = Array.isArray(room) ? room : [room];
      if (targets.length === 0) return;
      io.of(`/${namespace}`).to(targets).emit(event, payload);
    },
    attach(server) {
      io = server;
    },
  };
}
