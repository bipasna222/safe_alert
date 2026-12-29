import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import { pointSchema, type GeoPoint } from '../common/geojson.schema.js';
import { mediaSchema, maxMediaValidator, type MediaItem } from '../common/media.schema.js';
import { appendOnlyPlugin, jsonTransformPlugin } from '../common/plugins.js';
import { USER_ROLES, type UserRole } from '../users/user.constants.js';

/**
 * Case/report timeline entry ("case update").
 *
 * Append-only: a timeline that can be edited is not evidence. Corrections are new entries.
 * `subjectType`/`subjectId` use Mongoose `refPath`, so one timeline collection serves both
 * police cases and disaster reports.
 *
 * `visibility` controls what the *citizen* may see: `reporter` entries are shown in "My
 * reports" (controlled, sanitised wording); `internal` entries are staff-only and never
 * serialised to citizens.
 */

export const TIMELINE_SUBJECT_TYPES = ['PoliceCase', 'DisasterReport'] as const;
export const CASE_UPDATE_TYPES = [
  'status_change',
  'note',
  'assignment',
  'priority_change',
  'location_update',
  'media_added',
  'escalation',
  'system',
] as const;
export const UPDATE_VISIBILITIES = ['internal', 'reporter'] as const;

export interface ICaseUpdate {
  subjectType: (typeof TIMELINE_SUBJECT_TYPES)[number];
  subjectId: Types.ObjectId;
  type: (typeof CASE_UPDATE_TYPES)[number];
  /** Absent for system-generated entries (timers, escalations). */
  author?: Types.ObjectId;
  authorRole?: UserRole;
  fromStatus?: string;
  toStatus?: string;
  note?: string;
  visibility: (typeof UPDATE_VISIBILITIES)[number];
  /** Position for `location_update` entries (SOS trail, officer check-in). */
  location?: GeoPoint;
  accuracyMeters?: number;
  media: MediaItem[];
  createdAt: Date;
}

export type CaseUpdateDocument = HydratedDocument<ICaseUpdate>;

const caseUpdateSchema = new Schema<ICaseUpdate>(
  {
    subjectType: { type: String, enum: TIMELINE_SUBJECT_TYPES, required: true },
    subjectId: { type: Schema.Types.ObjectId, required: true, refPath: 'subjectType' },
    type: { type: String, enum: CASE_UPDATE_TYPES, required: true },
    author: { type: Schema.Types.ObjectId, ref: 'User' },
    authorRole: { type: String, enum: USER_ROLES },
    fromStatus: { type: String, trim: true, maxlength: 40 },
    toStatus: { type: String, trim: true, maxlength: 40 },
    note: { type: String, trim: true, maxlength: 2000 },
    visibility: { type: String, enum: UPDATE_VISIBILITIES, default: 'internal' },
    location: { type: pointSchema, default: undefined },
    accuracyMeters: { type: Number, min: 0, max: 100_000 },
    media: { type: [mediaSchema], default: [], validate: maxMediaValidator },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

caseUpdateSchema.index({ subjectType: 1, subjectId: 1, createdAt: 1 }); // timeline in order
caseUpdateSchema.index({ location: '2dsphere' });

caseUpdateSchema.pre('validate', function () {
  if (this.type === 'status_change' && (!this.fromStatus || !this.toStatus)) {
    this.invalidate('toStatus', 'status_change entries need fromStatus and toStatus');
  }
  if (this.type === 'note' && !this.note) this.invalidate('note', 'note entries need text');
  if (this.type === 'location_update' && !this.location) {
    this.invalidate('location', 'location_update entries need a location');
  }
  if (this.author && !this.authorRole)
    this.invalidate('authorRole', 'authorRole is required when author is set');
});

appendOnlyPlugin(caseUpdateSchema, 'Case update');
jsonTransformPlugin(caseUpdateSchema);

export const CaseUpdateModel = model<ICaseUpdate>('CaseUpdate', caseUpdateSchema);
