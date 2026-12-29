import { api, type PublicAlert } from '@/api';
import { prefs } from '@/utils/storage';
import { getCurrentFix, getLocationPermission } from '../location/locationService';
import type { AlertTier } from '../push/pushPayload';

/**
 * The fallback for a push that never arrived (notifications off, no token yet, the OS dropped
 * or delayed it, the phone was offline): when the app opens or comes back to the foreground,
 * look for alerts in force whose zone contains this device and that have not been shown yet.
 *
 * Privacy: both calls are anonymous (no bearer token) and the position is only sent as the
 * public "which zones contain this point?" question, never tied to an account.
 * It never asks for location permission; without it, there is nothing to check.
 */
export const ALERT_CHECK_MIN_INTERVAL_MS = 2 * 60_000;

export interface AlertHere {
  alert: PublicAlert;
  tier: AlertTier;
  /** Stored once shown, so the same version is never taken over twice. */
  seenKey: string;
}

export const seenKeyFor = (alert: Pick<PublicAlert, 'id' | 'updatedAt'>): string => `${alert.id}@${alert.updatedAt}`;

const tierFor = (level: PublicAlert['level']): AlertTier => (level === 'critical' ? 'critical' : level === 'advisory' ? 'urgent' : 'standard');

export async function findUnseenAlertHere(now: Date = new Date()): Promise<AlertHere | null> {
  const alerts = (await api.alerts.active()).filter(
    (alert) => alert.status === 'active' && alert.level !== 'info' && Date.parse(alert.expiresAt) > now.getTime(),
  );
  if (alerts.length === 0) return null; // the usual case: no location needed at all

  const permission = await getLocationPermission().catch(() => null);
  if (permission?.state !== 'granted') return null;
  const fix = await getCurrentFix().catch(() => null);
  if (!fix) return null;

  const zonesHere = new Set((await api.zones.active({ lat: fix.latitude, lng: fix.longitude, limit: 50 })).items.map((zone) => zone.id));
  const seen = new Set(await prefs.seenAlerts());
  // The server lists critical alerts first.
  const alert = alerts.find((candidate) => zonesHere.has(candidate.zone.id) && !seen.has(seenKeyFor(candidate)));
  return alert ? { alert, tier: tierFor(alert.level), seenKey: seenKeyFor(alert) } : null;
}
