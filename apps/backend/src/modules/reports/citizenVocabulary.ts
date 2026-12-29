import type { CaseStatus } from '../police/policeCase.model.js';
import type { DisasterReportStatus } from './disasterReport.model.js';

/**
 * What citizens are told. Internal workflow states (triaged, escalated, reopened, …) are
 * collapsed into a small, calm vocabulary so internal operations are not exposed and the
 * mobile app has a short list to translate into Nepali and English.
 */

export const CITIZEN_DISASTER_STATUS = {
  submitted: 'received',
  under_review: 'under_review',
  needs_info: 'more_information_needed',
  verified: 'verified',
  rejected: 'not_accepted',
  duplicate: 'merged_with_existing_report',
  forwarded: 'forwarded',
  cancelled: 'cancelled',
  resolved: 'resolved',
} as const satisfies Record<DisasterReportStatus, string>;

export const CITIZEN_CASE_STATUS = {
  new: 'received',
  under_verification: 'received',
  triaged: 'received',
  escalated: 'received',
  reopened: 'received',
  assigned: 'responder_assigned',
  acknowledged: 'responder_assigned',
  en_route: 'responder_on_the_way',
  on_scene: 'responder_on_scene',
  resolved: 'resolved',
  closed: 'closed',
  rejected: 'not_accepted',
} as const satisfies Record<CaseStatus, string>;

export type CitizenDisasterStatus = (typeof CITIZEN_DISASTER_STATUS)[DisasterReportStatus];
export type CitizenCaseStatus = (typeof CITIZEN_CASE_STATUS)[CaseStatus];

export const CITIZEN_DISASTER_STATUSES = [...new Set(Object.values(CITIZEN_DISASTER_STATUS))] as [
  CitizenDisasterStatus,
  ...CitizenDisasterStatus[],
];
export const CITIZEN_CASE_STATUSES = [...new Set(Object.values(CITIZEN_CASE_STATUS))] as [
  CitizenCaseStatus,
  ...CitizenCaseStatus[],
];

/** Raw statuses that map to a given citizen-facing status (for filtering "my reports"). */
export function rawStatusesFor<S extends string>(
  mapping: Record<S, string>,
  citizenStatus: string,
): S[] {
  return (Object.keys(mapping) as S[]).filter((raw) => mapping[raw] === citizenStatus);
}

/** Fixed, reviewed wording for the reporter-visible timeline. */
export const TIMELINE_TEXT = {
  disasterReceived: 'Your report was received.',
  underReview: 'An official has started reviewing your report.',
  verified: 'Your report was verified by an official.',
  disasterResolved: 'The incident you reported has been marked as resolved. Thank you.',
  merged: 'Your report was merged with an existing report of the same incident.',
  cancelled: 'You cancelled this report.',
  caseReceived: 'Your report was received and is waiting for a dispatcher.',
  sosReceived:
    'Your SOS was received. Help is being arranged. If you can, call the emergency number.',
  responderAssigned: 'A responder has been assigned.',
  responderOnTheWay: 'A responder is on the way.',
  responderOnScene: 'A responder has arrived.',
  resolved: 'Your case has been resolved.',
  closed: 'Your case has been closed.',
  needsInfo: (message: string) => `More information is needed: ${message}`,
  notAccepted: (reason: string) => `Your report could not be accepted: ${reason}`,
  caseNotAccepted: (reason: string) => `Your report could not be acted on: ${reason}`,
} as const;
