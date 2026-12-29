/**
 * Phone number normalisation to E.164, so `9841234567`, `+977 984-1234567` and
 * `00977 9841234567` all collide on the unique index instead of creating duplicates.
 *
 * Only Nepal-specific shortcut: a bare 10-digit mobile number starting 96/97/98 is assumed to
 * be Nepali and receives the +977 prefix. Everything else must already carry a country code.
 */

export const E164_PATTERN = /^\+[1-9]\d{7,14}$/;

export function normalizePhone(raw: string): string {
  const compact = raw.replace(/[\s\-().]/g, '');
  if (/^9[678]\d{8}$/.test(compact)) return `+977${compact}`;
  if (compact.startsWith('00')) return `+${compact.slice(2)}`;
  return compact;
}
