/**
 * National emergency numbers shown for one-tap dialling (SRS FR-CIT-015).
 *
 * SRS §2: "verify current numbers before launch". They live in one place so a correction is a
 * one-line change. SafeAlert complements these numbers; it never replaces them.
 */
export interface EmergencyNumber {
  id: 'police' | 'fire' | 'ambulance';
  number: string;
}

export const EMERGENCY_NUMBERS: readonly EmergencyNumber[] = [
  { id: 'police', number: '100' },
  { id: 'fire', number: '101' },
  { id: 'ambulance', number: '102' },
];

export const PRIMARY_EMERGENCY_NUMBER = '100';
