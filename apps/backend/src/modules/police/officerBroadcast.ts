import type { Types } from 'mongoose';
import {
  rooms,
  type OfficerDutyEvent,
  type OfficerLocationEvent,
  type RealtimeHub,
} from '../realtime/realtime.hub.js';

/**
 * Live officer updates go ONLY to the command room of each of the officer's stations, which
 * only dispatchers and police admins of that station can join — the same people who can read
 * officer positions over REST (`officer:read_availability`, row-scoped to their stations).
 * Other officers and citizens never receive them.
 */
const commandRooms = (stationIds: readonly (Types.ObjectId | string)[]) =>
  stationIds.map((id) => rooms.stationCommand(String(id)));

export function broadcastOfficerLocation(
  realtime: RealtimeHub,
  stationIds: readonly (Types.ObjectId | string)[],
  event: OfficerLocationEvent,
): void {
  realtime.emit('police', commandRooms(stationIds), 'officer:location', event);
}

export function broadcastOfficerDuty(
  realtime: RealtimeHub,
  stationIds: readonly (Types.ObjectId | string)[],
  event: OfficerDutyEvent,
): void {
  realtime.emit('police', commandRooms(stationIds), 'officer:duty', event);
}
