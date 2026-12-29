import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import { jsonTransformPlugin } from '../common/plugins.js';

/**
 * Emergency alert (SRS §7).
 *
 * GEOGRAPHIC RULE: an alert targets an APPROVED affected area (`zone`) and nothing else. The
 * service refuses any zone that is not approved and currently valid; there is no way to give an
 * alert a coordinate, radius or ad-hoc polygon.
 *
 * Alerts are immutable once issued (the audit trail must show exactly what people were told).
 * Changing course creates a NEW linked record:
 *   - `update`       — revised wording/level, same zone, `relatedAlert` = the original;
 *   - `cancellation` — an all-clear or a correction, `relatedAlert` = the original.
 * Only the root alert's `status` changes (to `cancelled`).
 *
 * Fan-out (working out who is told and queueing their notifications) runs right after the
 * record is created. `fanout.status` stays `pending` until it has completed, so if the process
 * dies half-way the expiry/retry sweeper runs it again; per-recipient dedupe keys make the
 * re-run harmless.
 */

export const ALERT_KINDS = ['alert', 'update', 'cancellation'] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
export const ALERT_LEVELS = ['critical', 'advisory', 'info'] as const;
export type AlertLevel = (typeof ALERT_LEVELS)[number];
export const ALERT_STATUSES = ['issued', 'cancelled'] as const;
export const CANCELLATION_TYPES = ['all_clear', 'correction'] as const;
export const FANOUT_STATUSES = ['pending', 'done'] as const;

export interface LocalizedText {
  en: string;
  ne?: string;
}

export interface IAlert {
  kind: AlertKind;
  level: AlertLevel;
  /** Only meaningful on the root (`kind: alert`); updates/cancellations stay `issued`. */
  status: (typeof ALERT_STATUSES)[number];
  zone: Types.ObjectId;
  title: LocalizedText;
  body: LocalizedText;
  instructions?: LocalizedText;
  /** Human description of the affected district/region, e.g. "Melamchi, Sindhupalchok". */
  areaName?: LocalizedText;
  /** Citizens living in these districts who are NOT inside the zone get an informational notice. */
  informDistrictCodes: string[];
  issuedBy: Types.ObjectId;
  issuedAt: Date;
  expiresAt: Date;
  /** The root alert this update/cancellation refers to. */
  relatedAlert?: Types.ObjectId;
  cancellation?: {
    type: (typeof CANCELLATION_TYPES)[number];
    reason: string;
    by: Types.ObjectId;
    at: Date;
  };
  /** How many people were notified when this record was issued. */
  audience: { inside: number; outside: number };
  fanout: {
    status: (typeof FANOUT_STATUSES)[number];
    attempts: number;
    lastError?: string;
    completedAt?: Date;
  };
  /** Set by the expiry sweeper once the expiry has been processed (root alerts only). */
  expiredAt?: Date;
  /** Client-supplied key: a retried issue request returns this alert instead of a duplicate. */
  idempotencyKey?: string;
  createdAt: Date;
  updatedAt: Date;
}

export type AlertDocument = HydratedDocument<IAlert>;

const text = (required: boolean, max: number) =>
  new Schema<LocalizedText>(
    {
      en: { type: String, required, trim: true, maxlength: max },
      ne: { type: String, trim: true, maxlength: max },
    },
    { _id: false },
  );

const alertSchema = new Schema<IAlert>(
  {
    kind: { type: String, enum: ALERT_KINDS, required: true },
    level: { type: String, enum: ALERT_LEVELS, required: true },
    status: { type: String, enum: ALERT_STATUSES, default: 'issued' },
    zone: { type: Schema.Types.ObjectId, ref: 'AffectedArea', required: true, immutable: true },
    // Titles/bodies are shown on lock screens: short, and never personal.
    title: { type: text(true, 120), required: true },
    body: { type: text(true, 500), required: true },
    instructions: { type: text(false, 1000), default: undefined },
    areaName: { type: text(false, 150), default: undefined },
    informDistrictCodes: { type: [{ type: String, trim: true, maxlength: 20 }], default: [] },
    issuedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    issuedAt: { type: Date, required: true, default: Date.now, immutable: true },
    expiresAt: { type: Date, required: true, immutable: true },
    relatedAlert: { type: Schema.Types.ObjectId, ref: 'Alert', immutable: true },
    cancellation: {
      type: new Schema(
        {
          type: { type: String, enum: CANCELLATION_TYPES, required: true },
          reason: { type: String, required: true, trim: true, maxlength: 500 },
          by: { type: Schema.Types.ObjectId, ref: 'User', required: true },
          at: { type: Date, required: true },
        },
        { _id: false },
      ),
      default: undefined,
    },
    audience: {
      inside: { type: Number, default: 0, min: 0 },
      outside: { type: Number, default: 0, min: 0 },
    },
    fanout: {
      status: { type: String, enum: FANOUT_STATUSES, default: 'pending' },
      attempts: { type: Number, default: 0, min: 0 },
      lastError: { type: String, trim: true, maxlength: 300 },
      completedAt: Date,
    },
    expiredAt: Date,
    idempotencyKey: { type: String, trim: true, maxlength: 100 },
  },
  { timestamps: true },
);

alertSchema.index({ kind: 1, issuedAt: -1 });
alertSchema.index({ zone: 1, kind: 1, status: 1 });
alertSchema.index({ relatedAlert: 1, issuedAt: 1 });
alertSchema.index({ status: 1, expiresAt: 1 });
alertSchema.index({ 'fanout.status': 1, issuedAt: 1 }); // fan-out retry sweeper
alertSchema.index({ kind: 1, status: 1, expiredAt: 1, expiresAt: 1 }); // expiry sweeper
alertSchema.index(
  { issuedBy: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);

alertSchema.pre('validate', function () {
  if (this.kind !== 'alert' && !this.relatedAlert) {
    this.invalidate('relatedAlert', 'updates and cancellations must reference the original alert');
  }
  if (this.kind === 'alert' && this.relatedAlert) {
    this.invalidate('relatedAlert', 'an original alert has no related alert');
  }
  if (this.expiresAt <= this.issuedAt)
    this.invalidate('expiresAt', 'expiresAt must be after issuedAt');
  if (this.status === 'cancelled' && !this.cancellation) {
    this.invalidate('cancellation', 'a cancelled alert records why');
  }
});

jsonTransformPlugin(alertSchema);

export const AlertModel = model<IAlert>('Alert', alertSchema);
