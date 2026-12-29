import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import { pointSchema, type GeoPoint } from '../common/geojson.schema.js';
import { jsonTransformPlugin } from '../common/plugins.js';

/**
 * A citizen's last known position, used ONLY to decide whether they are inside an approved
 * danger zone when an alert is issued (SRS §7.3–7.4).
 *
 * Privacy by design: one row per user (overwritten, never a trail); exists only while the user
 * keeps sharing (DELETE withdraws it at once); expires automatically after 24 hours
 * (`LOCATION_RETENTION_SECONDS`) even if the app stops reporting; and is never returned by any
 * API — dashboards see only audience COUNTS.
 */

export const LOCATION_RETENTION_SECONDS = 24 * 3600;

export interface IUserLocation {
  user: Types.ObjectId;
  location: GeoPoint;
  accuracyMeters?: number;
  /** Server time of the last update; the freshness window is measured from here. */
  capturedAt: Date;
}

export type UserLocationDocument = HydratedDocument<IUserLocation>;

const userLocationSchema = new Schema<IUserLocation>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    location: { type: pointSchema, required: true },
    accuracyMeters: { type: Number, min: 0, max: 100_000 },
    capturedAt: { type: Date, required: true, default: Date.now },
  },
  { timestamps: false },
);

userLocationSchema.index({ user: 1 }, { unique: true });
userLocationSchema.index({ location: '2dsphere' });
userLocationSchema.index({ capturedAt: 1 }, { expireAfterSeconds: LOCATION_RETENTION_SECONDS });

jsonTransformPlugin(userLocationSchema);

export const UserLocationModel = model<IUserLocation>('UserLocation', userLocationSchema);
