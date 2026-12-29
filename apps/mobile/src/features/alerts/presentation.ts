import type { Localized, PublicAlert } from '@/api';
import type { AlertTier, Audience } from '../push/pushPayload';

/**
 * How an alert is shown. The alarming full-screen style is reserved for people inside the
 * affected area; everyone else sees calm information, and a called-off or ended alert says so.
 */
export type Presentation = 'emergency' | 'informational' | 'all_clear' | 'expired';

export function presentationFor(input: {
  alert?: Pick<PublicAlert, 'status' | 'expiresAt'> | undefined;
  audience?: Audience | undefined;
  tier?: AlertTier | undefined;
  now?: Date;
}): Presentation {
  const now = (input.now ?? new Date()).getTime();
  if (input.alert?.status === 'cancelled' || input.tier === 'all_clear') return 'all_clear';
  if (input.alert?.status === 'expired' || (input.alert && Date.parse(input.alert.expiresAt) <= now)) return 'expired';
  if (input.audience === 'outside_zone' || input.tier === 'standard') return 'informational';
  // Inside the zone, or opened from "you are in a danger zone" / the safety screen.
  return 'emergency';
}

/** The in-app tone is for a critical alert shown as an emergency, nothing less. */
export const shouldSound = (presentation: Presentation, tier: AlertTier | undefined): boolean =>
  presentation === 'emergency' && tier === 'critical';

export const pickText = (text: Localized | undefined, language: 'en' | 'ne'): string | undefined =>
  text ? (language === 'ne' && text.ne ? text.ne : text.en) : undefined;
