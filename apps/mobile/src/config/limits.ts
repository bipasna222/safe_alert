/** Limits that mirror the backend's validation (apps/backend: reports.validation.ts, utils/validation.ts). */
export const LIMITS = {
  descriptionMin: { disaster: 5, police: 3 },
  descriptionMax: 2000,
  addressMax: 250,
  displayNameMin: 2,
  displayNameMax: 80,
  passwordMin: 8,
  passwordMax: 128,
  mediaMax: 10,
  respondMin: 2,
  respondMax: 1000,
  /** SRS FR-CIT-012: warn when GPS accuracy is worse than this. */
  poorAccuracyMeters: 100,
  /** Above this a fix is treated as network/cell-derived rather than satellite GPS. */
  networkAccuracyMeters: 500,
  /** Warn when the incident pin is farther than this from the reporter's own position. */
  farFromReporterMeters: 1000,
  maxImageBytes: 15 * 1024 * 1024,
  maxVideoBytes: 100 * 1024 * 1024,
  maxAudioBytes: 25 * 1024 * 1024,
  maxVideoSeconds: 120,
  maxAudioSeconds: 300,
} as const;
