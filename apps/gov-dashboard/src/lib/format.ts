const NEPAL = 'Asia/Kathmandu';
export const formatDateTime = (iso?: string): string =>
  iso ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: NEPAL }).format(new Date(iso)) : '—';
export const formatDate = (iso?: string): string => (iso ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: NEPAL }).format(new Date(iso)) : '—');
export const titleCase = (value: string): string => value.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
export const formatKm2 = (n: number): string => (n < 1 ? `${(n * 100).toFixed(1)} ha` : `${n.toFixed(n < 100 ? 2 : 0)} km²`);
export const formatCoord = ([lng, lat]: [number, number]): string => `${lat.toFixed(5)}°N, ${lng.toFixed(5)}°E`;
/** ISO string for a `datetime-local` input interpreted in Nepal time (UTC+05:45), and back. */
export const toLocalInput = (iso: string): string => new Date(new Date(iso).getTime() + 345 * 60_000).toISOString().slice(0, 16);
export const fromLocalInput = (local: string): string => new Date(new Date(`${local}:00.000Z`).getTime() - 345 * 60_000).toISOString();
