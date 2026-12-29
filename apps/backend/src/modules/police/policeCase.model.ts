import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import { pointSchema, type GeoPoint } from '../common/geojson.schema.js';
import { mediaSchema, maxMediaValidator, type MediaItem } from '../common/media.schema.js';
import { nextSequence } from '../common/counter.model.js';
import { jsonTransformPlugin, stateMachinePlugin } from '../common/plugins.js';
import { LOCATION_SOURCES } from '../reports/disasterReport.model.js';
import type { TransitionMap } from '../../utils/stateMachine.js';

/**
 * Police case: the dispatcher's unit of work.
 *
 * A citizen's police-type report (or SOS) is stored directly as the case's `incident` block
 * rather than as a separate Report document: a police report's whole purpose is to become a
 * case, so a second collection would only add a join and a consistency problem. Citizen
 * "My reports" queries both this collection and DisasterReport.
 *
 * Concurrency: `optimisticConcurrency` makes every save conditional on the document version,
 * so two dispatchers cannot silently overwrite each other (the loser gets a VersionError,
 * mapped to HTTP 409 CONFLICT_STATE).
 */

export const POLICE_CASE_CATEGORIES = [
  'theft',
  'assault',
  'domestic_violence',
  'traffic_accident',
  'fire',
  'medical_emergency',
  'missing_person',
  'suspicious_activity',
  'harassment',
  'disaster_support',
  'other',
] as const;
export type PoliceCaseCategory = (typeof POLICE_CASE_CATEGORIES)[number];

export const CASE_SOURCES = [
  'citizen_report',
  'sos',
  'government_request',
  'dispatcher_created',
] as const;
export type CaseSource = (typeof CASE_SOURCES)[number];

export const CASE_PRIORITIES = ['critical', 'high', 'medium', 'low'] as const;
export type CasePriority = (typeof CASE_PRIORITIES)[number];

/**
 * Numeric rank (0 = most urgent). Sorting by the priority *string* would order
 * critical, high, low, medium alphabetically; dispatch queues sort by this rank instead.
 */
export const PRIORITY_RANK: Readonly<Record<CasePriority, number>> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export const CASE_STATUSES = [
  'new',
  'under_verification',
  'triaged',
  'assigned',
  'acknowledged',
  'en_route',
  'on_scene',
  'resolved',
  'closed',
  'reopened',
  'escalated',
  'rejected',
] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];

/**
 * Workflow from ARCHITECTURE.md §6.2, with an explicit verification step:
 *   new (pending) → under_verification → triaged (verified) → assigned → … → resolved → closed.
 * Only an SOS may be assigned straight from `new` (enforced in the service).
 */
export const CASE_TRANSITIONS: TransitionMap<CaseStatus> = {
  new: ['under_verification', 'triaged', 'assigned', 'rejected', 'escalated'],
  under_verification: ['triaged', 'rejected', 'escalated'],
  triaged: ['assigned', 'rejected', 'escalated'],
  assigned: ['acknowledged', 'triaged', 'escalated'],
  // `assigned` is reachable again from the field states so a dispatcher can reassign a case
  // whose officer cannot continue (the new officer must acknowledge afresh).
  acknowledged: ['en_route', 'on_scene', 'assigned', 'escalated'],
  en_route: ['on_scene', 'assigned', 'escalated'],
  on_scene: ['resolved', 'assigned', 'escalated'],
  resolved: ['closed', 'on_scene'],
  closed: ['reopened'],
  reopened: ['triaged'],
  escalated: ['triaged'],
  rejected: [],
};

export const OUTCOME_CODES = [
  'resolved_on_scene',
  'referred_to_other_agency',
  'no_action_needed',
  'false_report',
  'unable_to_locate',
  'other',
] as const;

export interface IPoliceCase {
  /** Human-friendly unique id, e.g. "PC-2026-000123". Generated atomically. */
  caseNumber: string;
  station: Types.ObjectId;
  source: CaseSource;
  category: PoliceCaseCategory;
  priority: CasePriority;
  /** Derived from `priority`; lets queues sort most-urgent-first. */
  priorityRank: number;
  status: CaseStatus;
  isSos: boolean;

  reporter?: Types.ObjectId;
  reporterPseudonym?: string;
  description: string;
  /** Where the incident was reported — a point, never an area. */
  incidentLocation: GeoPoint;
  accuracyMeters?: number;
  locationSource: (typeof LOCATION_SOURCES)[number];
  address?: string;
  media: MediaItem[];
  idempotencyKey?: string;
  /** Hazard zone that prompted a government support request (reference only). */
  sourceAffectedArea?: Types.ObjectId;

  dispatcher?: Types.ObjectId;
  /** Deadline for someone to acknowledge; drives the escalation worker. */
  ackDeadlineAt?: Date;
  escalatedAt?: Date;
  resolvedAt?: Date;
  outcomeCode?: (typeof OUTCOME_CODES)[number];
  closedBy?: Types.ObjectId;
  closedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type PoliceCaseDocument = HydratedDocument<IPoliceCase>;

const policeCaseSchema = new Schema<IPoliceCase>(
  {
    caseNumber: { type: String, required: true, immutable: true },
    station: { type: Schema.Types.ObjectId, ref: 'PoliceStation', required: true },
    source: { type: String, enum: CASE_SOURCES, required: true },
    category: { type: String, enum: POLICE_CASE_CATEGORIES, required: true },
    priority: { type: String, enum: CASE_PRIORITIES, default: 'medium' },
    priorityRank: { type: Number, min: 0, max: 3 },
    status: { type: String, enum: CASE_STATUSES, default: 'new' },
    isSos: { type: Boolean, default: false },

    reporter: { type: Schema.Types.ObjectId, ref: 'User' },
    reporterPseudonym: { type: String, trim: true, maxlength: 40 },
    description: { type: String, required: true, trim: true, minlength: 3, maxlength: 2000 },
    incidentLocation: { type: pointSchema, required: true },
    accuracyMeters: { type: Number, min: 0, max: 100_000 },
    locationSource: { type: String, enum: LOCATION_SOURCES, required: true },
    address: { type: String, trim: true, maxlength: 250 },
    media: { type: [mediaSchema], default: [], validate: maxMediaValidator },
    idempotencyKey: { type: String, trim: true, minlength: 8, maxlength: 100 },
    sourceAffectedArea: { type: Schema.Types.ObjectId, ref: 'AffectedArea' },

    dispatcher: { type: Schema.Types.ObjectId, ref: 'User' },
    ackDeadlineAt: Date,
    escalatedAt: Date,
    resolvedAt: Date,
    outcomeCode: { type: String, enum: OUTCOME_CODES },
    closedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    closedAt: Date,
  },
  { timestamps: true, optimisticConcurrency: true },
);

// Registered first so an illegal status jump is reported as INVALID_TRANSITION before any
// field-level requirement of the target status.
stateMachinePlugin(policeCaseSchema, {
  path: 'status',
  transitions: CASE_TRANSITIONS,
  entity: 'Police case',
});

policeCaseSchema.index({ caseNumber: 1 }, { unique: true });
policeCaseSchema.index({ incidentLocation: '2dsphere' });
// Dispatch queue: "open cases of station X, most urgent first".
policeCaseSchema.index({ station: 1, status: 1, priorityRank: 1, createdAt: -1 });
policeCaseSchema.index({ station: 1, priorityRank: 1, _id: 1 }); // queue sorted by urgency
policeCaseSchema.index({ station: 1, createdAt: -1 });
policeCaseSchema.index({ reporter: 1, createdAt: -1 }); // citizen "my reports"
policeCaseSchema.index({ status: 1, ackDeadlineAt: 1 }); // escalation sweeper
policeCaseSchema.index(
  { reporter: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);

policeCaseSchema.pre('validate', async function () {
  if (this.isNew && !this.caseNumber) {
    const year = new Date().getUTCFullYear();
    const sequence = await nextSequence(`policeCase:${year}`);
    this.caseNumber = `PC-${year}-${String(sequence).padStart(6, '0')}`;
  }

  if (this.isSos && this.isNew) this.priority = 'critical';
  this.priorityRank = PRIORITY_RANK[this.priority];

  const citizenOriginated = this.source === 'citizen_report' || this.source === 'sos';
  if (citizenOriginated && (!this.reporter || !this.reporterPseudonym)) {
    this.invalidate(
      'reporter',
      'reporter and reporterPseudonym are required for citizen-originated cases',
    );
  }
  if (this.source === 'sos' && !this.isSos)
    this.invalidate('isSos', 'source "sos" requires isSos=true');
  if (this.source === 'government_request' && !this.sourceAffectedArea) {
    this.invalidate('sourceAffectedArea', 'government requests must reference the affected area');
  }
  if (this.status === 'resolved' && !this.outcomeCode) {
    this.invalidate('outcomeCode', 'outcomeCode is required when a case is resolved');
  }
  if (this.status === 'closed' && (!this.closedBy || !this.closedAt)) {
    this.invalidate('closedBy', 'closedBy and closedAt are required when a case is closed');
  }
});

jsonTransformPlugin(policeCaseSchema);

export const PoliceCaseModel = model<IPoliceCase>('PoliceCase', policeCaseSchema);
