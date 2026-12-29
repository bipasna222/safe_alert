import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import { jsonTransformPlugin } from '../common/plugins.js';

/**
 * A notification addressed to one user: both the in-app inbox entry and the delivery record
 * for push/socket/SMS attempts.
 *
 * Push delivery rows (`channel: 'push'`) are one per (alert record, device) and double as a
 * durable send queue: `queued` → `sending` (claimed by one dispatcher) → `sent`, or back to
 * `queued` with `nextAttemptAt` after a transient error, or `failed`/`dropped` for good.
 * `delivered`/`openedAt` come from best-effort receipts sent by the app; FCM itself does not
 * report per-message delivery to the sender, so `sent` means "accepted by FCM", not "shown".
 *
 * Alert audiences (SRS §7): `audience` records whether the recipient was inside an approved
 * zone (`inside_zone` → critical priority) or merely informed (`outside_zone` → normal
 * priority). It is stored so officials can later see delivery coverage as counts, and so a
 * support person can explain why somebody received what they received.
 *
 * Idempotency: `dedupeKey` (e.g. `alert:<areaId>:<deviceId>`) has a unique partial index, so
 * a retried fan-out job cannot notify the same device twice.
 */

export const NOTIFICATION_TYPES = [
  'report_status',
  'case_assigned',
  'case_update',
  'alert_critical',
  'alert_advisory',
  'alert_info',
  'alert_all_clear',
  'system',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
export const ALERT_NOTIFICATION_TYPES: readonly NotificationType[] = [
  'alert_critical',
  'alert_advisory',
  'alert_info',
  'alert_all_clear',
];

export const NOTIFICATION_CHANNELS = ['push', 'socket', 'in_app', 'sms'] as const;
export const NOTIFICATION_PRIORITIES = ['critical', 'high', 'normal'] as const;
export const NOTIFICATION_AUDIENCES = ['inside_zone', 'outside_zone', 'not_applicable'] as const;
export const DELIVERY_STATUSES = [
  'queued',
  'sending',
  'sent',
  'delivered',
  'failed',
  'dropped',
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];
export const RELATED_MODELS = [
  'DisasterReport',
  'PoliceCase',
  'AffectedArea',
  'Assignment',
  'Alert',
] as const;

export interface INotification {
  user: Types.ObjectId;
  device?: Types.ObjectId;
  type: NotificationType;
  channel: (typeof NOTIFICATION_CHANNELS)[number];
  priority: (typeof NOTIFICATION_PRIORITIES)[number];
  audience: (typeof NOTIFICATION_AUDIENCES)[number];
  title: string;
  body: string;
  related?: { model: (typeof RELATED_MODELS)[number]; id: Types.ObjectId };
  dedupeKey?: string;
  status: (typeof DELIVERY_STATUSES)[number];
  attempts: number;
  lastError?: string;
  sentAt?: Date;
  deliveredAt?: Date;
  readAt?: Date;
  /** Push rows: the inbox entry this push announces (sent to the app so it can mark it read). */
  inboxEntry?: Types.ObjectId;
  /** Push rows: earliest time of the next attempt after a transient failure. */
  nextAttemptAt?: Date;
  /** Push rows: the dispatcher run that claimed the row, and until when the claim holds. */
  claimToken?: string;
  claimedUntil?: Date;
  /** Push rows: FCM message id once accepted. */
  providerMessageId?: string;
  /** Push rows: the app reported that the person opened the notification. */
  openedAt?: Date;
  /** Optional automatic cleanup time (MongoDB TTL index). */
  expiresAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type NotificationDocument = HydratedDocument<INotification>;

const notificationSchema = new Schema<INotification>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    device: { type: Schema.Types.ObjectId, ref: 'DeviceToken' },
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    channel: { type: String, enum: NOTIFICATION_CHANNELS, default: 'push' },
    priority: { type: String, enum: NOTIFICATION_PRIORITIES, default: 'normal' },
    audience: { type: String, enum: NOTIFICATION_AUDIENCES, default: 'not_applicable' },
    // Push text is a short summary on purpose: lock screens are public, so no private data.
    title: { type: String, required: true, trim: true, maxlength: 120 },
    body: { type: String, required: true, trim: true, maxlength: 500 },
    related: {
      type: new Schema(
        {
          model: { type: String, enum: RELATED_MODELS, required: true },
          id: { type: Schema.Types.ObjectId, required: true },
        },
        { _id: false },
      ),
      default: undefined,
    },
    dedupeKey: { type: String, trim: true, maxlength: 200 },
    status: { type: String, enum: DELIVERY_STATUSES, default: 'queued' },
    attempts: { type: Number, default: 0, min: 0, max: 20 },
    lastError: { type: String, trim: true, maxlength: 300 },
    sentAt: Date,
    deliveredAt: Date,
    readAt: Date,
    inboxEntry: { type: Schema.Types.ObjectId, ref: 'Notification' },
    nextAttemptAt: Date,
    claimToken: { type: String, maxlength: 64 },
    claimedUntil: Date,
    providerMessageId: { type: String, trim: true, maxlength: 300 },
    openedAt: Date,
    expiresAt: Date,
  },
  { timestamps: true },
);

notificationSchema.index({ user: 1, createdAt: -1 }); // inbox
notificationSchema.index({ user: 1, readAt: 1, createdAt: -1 }); // unread badge
notificationSchema.index(
  { dedupeKey: 1 },
  { unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } },
);
notificationSchema.index({ status: 1, createdAt: 1 }); // retry sweeper for queued/failed
// Push queue pick-up: due rows, critical first ('critical' < 'high' < 'normal' sorts correctly).
notificationSchema.index(
  { channel: 1, status: 1, priority: 1, nextAttemptAt: 1 },
  { partialFilterExpression: { channel: 'push' } },
);
notificationSchema.index({ claimToken: 1 }, { sparse: true });
notificationSchema.index({ 'related.model': 1, 'related.id': 1, audience: 1, status: 1 }); // delivery stats per zone/alert
notificationSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: 0, partialFilterExpression: { expiresAt: { $type: 'date' } } },
);

notificationSchema.pre('validate', function () {
  const isAlert = ALERT_NOTIFICATION_TYPES.includes(this.type);
  if (isAlert && this.audience === 'not_applicable') {
    this.invalidate(
      'audience',
      'alert notifications must record whether the user was inside or outside the zone',
    );
  }
  if (!isAlert && this.audience !== 'not_applicable') {
    this.invalidate('audience', 'audience applies only to alert notifications');
  }
  // Critical priority is reserved for people inside an approved danger zone (SRS §7.2).
  if (this.priority === 'critical' && this.audience !== 'inside_zone') {
    this.invalidate(
      'priority',
      'critical priority is reserved for users inside an approved danger zone',
    );
  }
  if (isAlert && !this.related)
    this.invalidate('related', 'alert notifications must reference their alert');
});

jsonTransformPlugin(notificationSchema);

export const NotificationModel = model<INotification>('Notification', notificationSchema);
