import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import { pointSchema, type GeoPoint } from '../common/geojson.schema.js';
import { mediaSchema, maxMediaValidator, type MediaItem } from '../common/media.schema.js';
import { jsonTransformPlugin, stateMachinePlugin } from '../common/plugins.js';
import type { TransitionMap } from '../../utils/stateMachine.js';

/**
 * Citizen disaster report (flood, landslide, earthquake damage, …).
 *
 * GEOGRAPHIC RULE (SRS GR-1…GR-4): `incidentLocation` is a single GeoJSON POINT — where the
 * citizen says the incident is, with the GPS accuracy. This model deliberately has NO area,
 * radius, buffer or polygon field. Affected areas exist only as AffectedArea documents,
 * drawn and approved by officials; they reference reports as evidence, never the reverse.
 */

export const DISASTER_CATEGORIES = [
  'flood',
  'landslide',
  'earthquake',
  'fire',
  'storm_lightning',
  'avalanche',
  'building_collapse',
  'road_blockage',
  'other',
] as const;
export type DisasterCategory = (typeof DISASTER_CATEGORIES)[number];

export const DISASTER_REPORT_STATUSES = [
  'submitted',
  'under_review',
  'needs_info',
  'verified',
  'rejected',
  'duplicate',
  'forwarded',
  'cancelled',
  'resolved',
] as const;
export type DisasterReportStatus = (typeof DISASTER_REPORT_STATUSES)[number];

/** Workflow from ARCHITECTURE.md §6.1. Terminal states have no outgoing edges. */
export const DISASTER_REPORT_TRANSITIONS: TransitionMap<DisasterReportStatus> = {
  submitted: ['under_review', 'cancelled'],
  under_review: ['needs_info', 'verified', 'rejected', 'duplicate', 'forwarded'],
  needs_info: ['under_review', 'cancelled'],
  // `resolved`: an official marks the incident as over / handled (after verification).
  verified: ['resolved'],
  resolved: [],
  rejected: [],
  duplicate: [],
  forwarded: [],
  cancelled: [],
};

export const SELF_SEVERITIES = ['low', 'medium', 'high', 'life_threatening'] as const;
export const LOCATION_SOURCES = ['gps', 'manual', 'network'] as const;

export interface IDisasterReport {
  reporter: Types.ObjectId;
  /** Copied from the citizen at submission so staff views never need the citizen's identity. */
  reporterPseudonym: string;
  category: DisasterCategory;
  description: string;
  selfSeverity?: (typeof SELF_SEVERITIES)[number];
  /** The REPORTED incident point. Not an affected area. */
  incidentLocation: GeoPoint;
  accuracyMeters?: number;
  locationSource: (typeof LOCATION_SOURCES)[number];
  address?: string;
  media: MediaItem[];
  status: DisasterReportStatus;
  /** Client-generated key that makes retries after a network failure idempotent. */
  idempotencyKey?: string;
  reviewedBy?: Types.ObjectId;
  reviewedAt?: Date;
  reviewNote?: string;
  rejectionReason?: string;
  duplicateOf?: Types.ObjectId;
  forwardedCase?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export type DisasterReportDocument = HydratedDocument<IDisasterReport>;

const disasterReportSchema = new Schema<IDisasterReport>(
  {
    reporter: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reporterPseudonym: { type: String, required: true, trim: true, maxlength: 40 },
    category: { type: String, enum: DISASTER_CATEGORIES, required: true },
    description: { type: String, required: true, trim: true, minlength: 5, maxlength: 2000 },
    selfSeverity: { type: String, enum: SELF_SEVERITIES },
    incidentLocation: { type: pointSchema, required: true },
    accuracyMeters: { type: Number, min: 0, max: 100_000 },
    locationSource: { type: String, enum: LOCATION_SOURCES, required: true },
    address: { type: String, trim: true, maxlength: 250 },
    media: { type: [mediaSchema], default: [], validate: maxMediaValidator },
    status: { type: String, enum: DISASTER_REPORT_STATUSES, default: 'submitted' },
    idempotencyKey: { type: String, trim: true, minlength: 8, maxlength: 100 },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: Date,
    reviewNote: { type: String, trim: true, maxlength: 1000 },
    rejectionReason: {
      type: String,
      trim: true,
      maxlength: 500,
      required: [
        function (this: IDisasterReport) {
          return this.status === 'rejected';
        },
        'rejectionReason is required when rejecting a report',
      ],
    },
    duplicateOf: {
      type: Schema.Types.ObjectId,
      ref: 'DisasterReport',
      required: [
        function (this: IDisasterReport) {
          return this.status === 'duplicate';
        },
        'duplicateOf is required when marking a report as duplicate',
      ],
    },
    forwardedCase: { type: Schema.Types.ObjectId, ref: 'PoliceCase' },
  },
  { timestamps: true, optimisticConcurrency: true },
);

// Registered first so an illegal status jump is reported as INVALID_TRANSITION before any
// field-level requirement of the target status.
stateMachinePlugin(disasterReportSchema, {
  path: 'status',
  transitions: DISASTER_REPORT_TRANSITIONS,
  entity: 'Disaster report',
});

// Idempotent submission: the same citizen retrying with the same key cannot create a second report.
disasterReportSchema.index(
  { reporter: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);
disasterReportSchema.index({ incidentLocation: '2dsphere' });
disasterReportSchema.index({ status: 1, createdAt: -1 }); // verification queue
disasterReportSchema.index({ category: 1, status: 1, createdAt: -1 });
disasterReportSchema.index({ reporter: 1, createdAt: -1 }); // "my reports"

disasterReportSchema.pre('validate', function () {
  const reviewed = ['verified', 'rejected', 'duplicate', 'forwarded', 'needs_info'] as const;
  if ((reviewed as readonly string[]).includes(this.status) && !this.reviewedBy) {
    this.invalidate('reviewedBy', `reviewedBy is required for status "${this.status}"`);
  }
});

jsonTransformPlugin(disasterReportSchema);

export const DisasterReportModel = model<IDisasterReport>('DisasterReport', disasterReportSchema);
