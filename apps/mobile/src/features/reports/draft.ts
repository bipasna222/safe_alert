import type { LocalMedia } from '@/api/cloudinary';
import type { DisasterReportInput, IncidentLocationInput, MediaInput, PoliceReportInput, ReportKind, SelfSeverity } from '@/api';
import { distanceMeters, type LatLng, type LocationSource } from '@/utils/geo';
import { newId } from '@/utils/id';
import type { DeviceFix } from '../location/locationService';
import { findOption } from './categories';

/**
 * The report being written. Two locations are kept apart on purpose:
 *
 *  - `reporterFix`: where the PERSON is (device GPS). Used to suggest and sanity-check;
 *    it is never sent as such.
 *  - `incident`: where the INCIDENT is. Starts empty and is set only by an explicit choice:
 *    "it happened here" (copies the fix, keeps its gps/network source and accuracy) or a pin
 *    placed on the map (`manual`, no accuracy). This is what is submitted, as a single point.
 */

export interface IncidentPoint extends LatLng {
  source: LocationSource;
  accuracyMeters: number | null;
}

export type EvidenceStatus = 'uploading' | 'uploaded' | 'failed';

export interface EvidenceItem {
  localId: string;
  local: LocalMedia;
  status: EvidenceStatus;
  progress: number;
  remote?: MediaInput;
  error?: string;
}

export interface ReportDraft {
  kind: ReportKind;
  categoryId: string | null;
  reporterFix: DeviceFix | null;
  incident: IncidentPoint | null;
  address: string;
  description: string;
  severity: SelfSeverity | null;
  evidence: EvidenceItem[];
  /** One per report, re-sent on every retry: the server de-duplicates on it. */
  idempotencyKey: string;
}

export type DraftAction =
  | { type: 'setCategory'; categoryId: string }
  | { type: 'setReporterFix'; fix: DeviceFix }
  | { type: 'useReporterFixAsIncident' }
  | { type: 'setIncidentFromMap'; point: LatLng }
  | { type: 'setAddress'; address: string }
  | { type: 'setDescription'; description: string }
  | { type: 'setSeverity'; severity: SelfSeverity | null }
  | { type: 'addEvidence'; item: EvidenceItem }
  | { type: 'updateEvidence'; localId: string; patch: Partial<Omit<EvidenceItem, 'localId' | 'local'>> }
  | { type: 'removeEvidence'; localId: string };

/** A pin moved less than this from a device fix is still that fix (map rounding, not a correction). */
const SAME_POINT_METERS = 3;

export function createDraft(kind: ReportKind, idempotencyKey: string = newId()): ReportDraft {
  return { kind, categoryId: null, reporterFix: null, incident: null, address: '', description: '', severity: null, evidence: [], idempotencyKey };
}

export function draftReducer(draft: ReportDraft, action: DraftAction): ReportDraft {
  switch (action.type) {
    case 'setCategory':
      return { ...draft, categoryId: action.categoryId };
    case 'setReporterFix':
      return { ...draft, reporterFix: action.fix };
    case 'useReporterFixAsIncident': {
      const fix = draft.reporterFix;
      if (!fix) return draft;
      return { ...draft, incident: { latitude: fix.latitude, longitude: fix.longitude, source: fix.source, accuracyMeters: fix.accuracyMeters } };
    }
    case 'setIncidentFromMap': {
      // Confirming the map without really moving the pin keeps the original GPS/network fix.
      const previous = draft.incident;
      if (previous && previous.source !== 'manual' && distanceMeters(previous, action.point) < SAME_POINT_METERS) return draft;
      return { ...draft, incident: { ...action.point, source: 'manual', accuracyMeters: null } };
    }
    case 'setAddress':
      return { ...draft, address: action.address };
    case 'setDescription':
      return { ...draft, description: action.description };
    case 'setSeverity':
      return { ...draft, severity: action.severity };
    case 'addEvidence':
      return { ...draft, evidence: [...draft.evidence, action.item] };
    case 'updateEvidence':
      return { ...draft, evidence: draft.evidence.map((item) => (item.localId === action.localId ? { ...item, ...action.patch } : item)) };
    case 'removeEvidence':
      return { ...draft, evidence: draft.evidence.filter((item) => item.localId !== action.localId) };
  }
}

const round6 = (value: number) => Math.round(value * 1e6) / 1e6;

/** The `location` field of the report body: the incident point only. */
export function toIncidentLocationInput(incident: IncidentPoint, address: string): IncidentLocationInput {
  const trimmed = address.trim();
  return {
    latitude: round6(incident.latitude),
    longitude: round6(incident.longitude),
    source: incident.source,
    // Accuracy describes a device fix; a hand-placed pin has none.
    ...(incident.source !== 'manual' && incident.accuracyMeters != null ? { accuracyMeters: Math.round(incident.accuracyMeters * 10) / 10 } : {}),
    ...(trimmed ? { address: trimmed.slice(0, 250) } : {}),
  };
}

export const pendingUploads = (draft: ReportDraft) => draft.evidence.filter((item) => item.status !== 'uploaded');
export const uploadedMedia = (draft: ReportDraft): MediaInput[] => draft.evidence.flatMap((item) => (item.status === 'uploaded' && item.remote ? [item.remote] : []));

export type SubmitBody = { kind: 'disaster'; body: DisasterReportInput } | { kind: 'police'; body: PoliceReportInput };

/** Builds the request body, or explains what is missing. */
export function buildSubmission(draft: ReportDraft): { ok: true; submission: SubmitBody } | { ok: false; missing: 'category' | 'location' | 'description' | 'uploads' } {
  const option = findOption(draft.kind, draft.categoryId);
  if (!option) return { ok: false, missing: 'category' };
  if (!draft.incident) return { ok: false, missing: 'location' };
  if (!draft.description.trim()) return { ok: false, missing: 'description' };
  if (pendingUploads(draft).length > 0) return { ok: false, missing: 'uploads' };

  const common = { description: draft.description.trim(), location: toIncidentLocationInput(draft.incident, draft.address), media: uploadedMedia(draft) };
  if (draft.kind === 'disaster') {
    return {
      ok: true,
      submission: {
        kind: 'disaster',
        body: { ...common, category: option.apiCategory as DisasterReportInput['category'], ...(draft.severity ? { selfSeverity: draft.severity } : {}) },
      },
    };
  }
  return { ok: true, submission: { kind: 'police', body: { ...common, category: option.apiCategory as PoliceReportInput['category'] } } };
}
