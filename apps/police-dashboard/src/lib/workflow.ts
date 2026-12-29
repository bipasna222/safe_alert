/**
 * The case workflow as staff see it, mapped onto the API's statuses:
 *
 *   Pending → Under verification → Verified → Assigned → In progress → Completed
 *   new       under_verification   triaged    assigned    en_route       resolved (awaiting sign-off)
 *                                             acknowledged on_scene      closed   (completed)
 *
 * Rejected is a terminal side exit (with a reason shown to the reporter). Only an SOS may be
 * assigned straight from Pending; the API enforces this (`VERIFY_FIRST`).
 */
import type { CaseStatus, Me, PoliceCase } from '../api/types';

export const STAGES = ['Pending', 'Under verification', 'Verified', 'Assigned', 'In progress', 'Completed'] as const;
export type Stage = (typeof STAGES)[number] | 'Rejected' | 'Escalated';

export const STAGE_OF: Record<CaseStatus, Stage> = {
  new: 'Pending',
  under_verification: 'Under verification',
  triaged: 'Verified',
  assigned: 'Assigned',
  acknowledged: 'Assigned',
  en_route: 'In progress',
  on_scene: 'In progress',
  resolved: 'Completed',
  closed: 'Completed',
  rejected: 'Rejected',
  escalated: 'Escalated',
  reopened: 'Pending',
};

/** The detailed label under the stage (e.g. "Assigned · acknowledged"). */
export const STATUS_LABEL: Record<CaseStatus, string> = {
  new: 'Pending',
  under_verification: 'Under verification',
  triaged: 'Verified',
  assigned: 'Assigned · awaiting acknowledgement',
  acknowledged: 'Assigned · acknowledged',
  en_route: 'In progress · en route',
  on_scene: 'In progress · on scene',
  resolved: 'Resolved · awaiting sign-off',
  closed: 'Completed',
  rejected: 'Rejected',
  escalated: 'Escalated',
  reopened: 'Reopened',
};

/** Status filter options grouped by stage (the API filters by one exact status). */
export const STATUS_GROUPS: { stage: string; statuses: CaseStatus[] }[] = [
  { stage: 'Pending', statuses: ['new', 'reopened'] },
  { stage: 'Under verification', statuses: ['under_verification'] },
  { stage: 'Verified', statuses: ['triaged'] },
  { stage: 'Assigned', statuses: ['assigned', 'acknowledged'] },
  { stage: 'In progress', statuses: ['en_route', 'on_scene'] },
  { stage: 'Completed', statuses: ['resolved', 'closed'] },
  { stage: 'Other', statuses: ['rejected', 'escalated'] },
];

export const TRACKABLE: readonly CaseStatus[] = ['assigned', 'acknowledged', 'en_route', 'on_scene'];
export const isTrackable = (status: CaseStatus) => TRACKABLE.includes(status);
export const isFinal = (status: CaseStatus) => status === 'closed' || status === 'rejected';

export type DispatchAction = 'start-verification' | 'verify' | 'reject' | 'assign' | 'reassign' | 'support' | 'complete' | 'reprioritise';
export type FieldAction = 'acknowledge' | 'decline' | 'en_route' | 'on_scene' | 'resolve';

/** What a dispatcher / police admin may do next. Mirrors the API's rules; the API re-checks all of them. */
export function dispatchActions(c: Pick<PoliceCase, 'status' | 'isSos'>, can: (p: string) => boolean): DispatchAction[] {
  const out: DispatchAction[] = [];
  const triage = can('police_case:triage'), assign = can('police_case:assign');
  if (triage && c.status === 'new') out.push('start-verification');
  if (triage && (c.status === 'new' || c.status === 'under_verification')) out.push('verify');
  if (assign && (c.status === 'triaged' || (c.status === 'new' && c.isSos))) out.push('assign');
  if (assign && TRACKABLE.includes(c.status)) out.push('reassign', 'support');
  if (can('police_case:close') && c.status === 'resolved') out.push('complete');
  if (triage && ['new', 'under_verification', 'triaged'].includes(c.status)) out.push('reject');
  if (triage && !isFinal(c.status) && !['new', 'under_verification'].includes(c.status)) out.push('reprioritise');
  return out;
}

/** What the signed-in officer may do on a case, given their assignment on it. */
export function fieldActions(c: Pick<PoliceCase, 'status' | 'assignments'>, me: Pick<Me, 'id' | 'permissions'>): FieldAction[] {
  if (!me.permissions.includes('police_case:field_update')) return [];
  const mine = c.assignments?.find((a) => a.officerId === me.id && (a.status === 'assigned' || a.status === 'acknowledged'));
  if (!mine) return [];
  if (mine.status === 'assigned') return ['acknowledge', 'decline'];
  if (mine.role !== 'primary') return [];
  if (c.status === 'acknowledged') return ['en_route', 'on_scene'];
  if (c.status === 'en_route') return ['on_scene'];
  if (c.status === 'on_scene') return ['resolve'];
  return [];
}

export const OUTCOMES: { value: import('../api/types').OutcomeCode; label: string }[] = [
  { value: 'resolved_on_scene', label: 'Resolved on scene' },
  { value: 'referred_to_other_agency', label: 'Referred to another agency' },
  { value: 'no_action_needed', label: 'No action needed' },
  { value: 'false_report', label: 'False report' },
  { value: 'unable_to_locate', label: 'Unable to locate' },
  { value: 'other', label: 'Other' },
];
export const CATEGORIES = ['theft', 'assault', 'domestic_violence', 'traffic_accident', 'fire', 'medical_emergency', 'missing_person', 'suspicious_activity', 'harassment', 'disaster_support', 'other'] as const;
export const PRIORITIES = ['critical', 'high', 'medium', 'low'] as const;
