import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import {
  polygonalGeometrySchema,
  polygonalGeometryValidator,
  toPlain,
} from '../common/geojson.schema.js';
import { jsonTransformPlugin, stateMachinePlugin } from '../common/plugins.js';
import {
  MAX_ZONE_AREA_KM2,
  MIN_ZONE_AREA_KM2,
  geodesicAreaKm2,
  normalizeWinding,
  validatePolygonalGeometry,
  type PolygonalGeometry,
} from '../../utils/geo.js';
import type { TransitionMap } from '../../utils/stateMachine.js';
import { DISASTER_CATEGORIES, type DisasterCategory } from '../reports/disasterReport.model.js';

/**
 * Affected area (hazard zone): the ONLY place alert geometry comes from.
 *
 * SRS GR-3/GR-4: an affected area is a polygon drawn by an authorised government official and
 * approved by a *different* official. Reports may be attached as `evidenceReports` so the
 * approver can see why the area was drawn — but evidence never influences `geometry`, and
 * nothing in this system computes geometry from report points.
 *
 * Lifecycle (ARCHITECTURE.md §6.1):
 *   draft → pending_approval → approved → lifted | expired | superseded
 *   pending_approval → draft (returned with a comment)
 *
 * Invariants enforced here (so they hold for every caller):
 *   - geometry is a valid, simple, closed Polygon/MultiPolygon inside Nepal, ≤ 2000 vertices;
 *   - area is computed on the server and must be within sane limits;
 *   - geometry can change only while the area is a draft; approved versions are immutable
 *     (an amendment is a new version with its own approval);
 *   - approvedBy ≠ draftedBy (four-eyes principle);
 *   - validity window is mandatory from submission on;
 *   - at most one approved version per lineage exists at a time.
 */

export const AREA_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'lifted',
  'expired',
  'superseded',
] as const;
export type AreaStatus = (typeof AREA_STATUSES)[number];

export const AREA_TRANSITIONS: TransitionMap<AreaStatus> = {
  draft: ['pending_approval'],
  pending_approval: ['approved', 'draft'],
  approved: ['lifted', 'expired', 'superseded'],
  lifted: [],
  expired: [],
  superseded: [],
};

export const AREA_SEVERITIES = ['low', 'moderate', 'high', 'severe'] as const;
export type AreaSeverity = (typeof AREA_SEVERITIES)[number];

export interface IAffectedArea {
  title: string;
  description?: string;
  hazardType: DisasterCategory;
  severity: AreaSeverity;
  /** Official-drawn polygon. Winding is normalised to RFC 7946 on save. */
  geometry: PolygonalGeometry;
  /** Geodesic area in km², computed by the server — client values are overwritten. */
  areaKm2: number;
  status: AreaStatus;
  /** Shared by all versions of the same zone. */
  lineage: Types.ObjectId;
  version: number;
  supersedes?: Types.ObjectId;
  validFrom?: Date;
  validUntil?: Date;
  draftedBy: Types.ObjectId;
  submittedAt?: Date;
  approvedBy?: Types.ObjectId;
  approvedAt?: Date;
  returnComment?: string;
  liftedBy?: Types.ObjectId;
  liftedAt?: Date;
  liftReason?: string;
  /** Reports that motivated the zone. Context for approvers only; never geometry. */
  evidenceReports: Types.ObjectId[];
  createdAt: Date;
  updatedAt: Date;
}

export type AffectedAreaDocument = HydratedDocument<IAffectedArea>;

const affectedAreaSchema = new Schema<IAffectedArea>(
  {
    title: { type: String, required: true, trim: true, minlength: 3, maxlength: 150 },
    description: { type: String, trim: true, maxlength: 2000 },
    hazardType: { type: String, enum: DISASTER_CATEGORIES, required: true },
    severity: { type: String, enum: AREA_SEVERITIES, required: true },
    geometry: {
      type: polygonalGeometrySchema,
      required: true,
      validate: polygonalGeometryValidator,
    },
    areaKm2: { type: Number, min: 0 },
    status: { type: String, enum: AREA_STATUSES, default: 'draft' },
    lineage: { type: Schema.Types.ObjectId, immutable: true },
    version: { type: Number, default: 1, min: 1, immutable: true },
    supersedes: { type: Schema.Types.ObjectId, ref: 'AffectedArea' },
    validFrom: Date,
    validUntil: Date,
    draftedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    submittedAt: Date,
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: Date,
    returnComment: { type: String, trim: true, maxlength: 1000 },
    liftedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    liftedAt: Date,
    liftReason: { type: String, trim: true, maxlength: 500 },
    evidenceReports: {
      type: [{ type: Schema.Types.ObjectId, ref: 'DisasterReport' }],
      default: [],
      validate: {
        validator: (ids: unknown[]) => ids.length <= 100,
        message: 'at most 100 evidence reports',
      },
    },
  },
  { timestamps: true, optimisticConcurrency: true },
);

// Registered first so an illegal status jump is reported as INVALID_TRANSITION before any
// field-level requirement of the target status.
stateMachinePlugin(affectedAreaSchema, {
  path: 'status',
  transitions: AREA_TRANSITIONS,
  entity: 'Affected area',
});

affectedAreaSchema.index({ geometry: '2dsphere' });
affectedAreaSchema.index({ status: 1, validUntil: 1 }); // public "active zones" + expiry sweeper
affectedAreaSchema.index({ hazardType: 1, status: 1, createdAt: -1 });
affectedAreaSchema.index({ lineage: 1, version: -1 }, { unique: true });
// Database-level guarantee: a lineage never has two approved (live) versions at once.
affectedAreaSchema.index(
  { lineage: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'approved' },
    name: 'one_approved_per_lineage',
  },
);
affectedAreaSchema.index({ draftedBy: 1, status: 1, updatedAt: -1 });

affectedAreaSchema.pre('validate', function () {
  const previousStatus = this.$locals.previousStatus as AreaStatus | undefined;

  if (this.isNew) {
    if (this.status !== 'draft')
      this.invalidate('status', 'an affected area must be created as a draft');
    if (!this.lineage) this.lineage = this._id;
  }

  // Geometry may only change while the area is (or is being created as) a draft.
  // NOTE: assigning `this.geometry` clears earlier errors on that path (Mongoose marks a
  // successfully set path valid), so the lock check must not be followed by an assignment.
  if (this.isModified('geometry')) {
    const geometry = toPlain(this.geometry) as PolygonalGeometry;
    if (!this.isNew && this.status !== 'draft') {
      this.invalidate(
        'geometry',
        'geometry can only be edited while the area is a draft; create a new version instead',
      );
    } else if (validatePolygonalGeometry(geometry).valid) {
      this.geometry = normalizeWinding(geometry);
      this.areaKm2 = Math.round(geodesicAreaKm2(this.geometry) * 1000) / 1000;
    }
  }
  if (
    typeof this.areaKm2 === 'number' &&
    (this.areaKm2 < MIN_ZONE_AREA_KM2 || this.areaKm2 > MAX_ZONE_AREA_KM2)
  ) {
    this.invalidate(
      'geometry',
      `area ${this.areaKm2} km² is outside the allowed range ${MIN_ZONE_AREA_KM2}–${MAX_ZONE_AREA_KM2} km²`,
    );
  }

  // Validity window is mandatory from submission onwards.
  if (this.status !== 'draft') {
    if (!this.validFrom || !this.validUntil) {
      this.invalidate(
        'validUntil',
        'validFrom and validUntil are required once an area is submitted',
      );
    } else if (this.validUntil <= this.validFrom) {
      this.invalidate('validUntil', 'validUntil must be after validFrom');
    }
  }
  if (this.status === 'pending_approval' && !this.submittedAt) this.submittedAt = new Date();

  // Approval: four-eyes and audit fields.
  if (this.status === 'approved') {
    if (!this.approvedBy || !this.approvedAt) {
      this.invalidate('approvedBy', 'approvedBy and approvedAt are required for approved areas');
    } else if (String(this.approvedBy) === String(this.draftedBy)) {
      this.invalidate(
        'approvedBy',
        'separation of duties: the drafter cannot approve their own area',
      );
    }
  }
  if (this.status === 'draft' && previousStatus === 'pending_approval' && !this.returnComment) {
    this.invalidate('returnComment', 'a comment is required when returning an area to draft');
  }
  if (this.status === 'lifted' && (!this.liftedBy || !this.liftReason)) {
    this.invalidate('liftReason', 'liftedBy and liftReason are required when lifting an area');
  }

  // Once approved, the published parameters are frozen (a change = a new version).
  if (!this.isNew && previousStatus === 'approved' && this.status === 'approved') {
    for (const path of ['validFrom', 'validUntil', 'hazardType', 'severity'] as const) {
      if (this.isModified(path))
        this.invalidate(
          path,
          `${path} cannot be changed on an approved area; create a new version`,
        );
    }
  }
});

jsonTransformPlugin(affectedAreaSchema);

export const AffectedAreaModel = model<IAffectedArea>('AffectedArea', affectedAreaSchema);
