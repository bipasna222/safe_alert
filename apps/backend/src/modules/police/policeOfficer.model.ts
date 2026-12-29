import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import { UserModel } from '../users/user.model.js';
import { POLICE_ROLES, type UserRole } from '../users/user.constants.js';
import { pointSchema, type GeoPoint } from '../common/geojson.schema.js';
import { jsonTransformPlugin } from '../common/plugins.js';

/**
 * Police staff profile (dispatchers, officers and police admins all have one).
 *
 * `stationIds` is the row-level scope used by every police query: a dispatcher sees cases of
 * the stations listed here and nothing else. The first entry is the home station.
 *
 * `lastLocation` exists only while `dutyStatus` is `on_duty` — going off duty clears it, so
 * the system never retains an officer's whereabouts outside working hours.
 */

export const DUTY_STATUSES = ['on_duty', 'off_duty', 'on_leave'] as const;
export type DutyStatus = (typeof DUTY_STATUSES)[number];

export interface IPoliceOfficer {
  user: Types.ObjectId;
  /** Copy of the user's police role, set by the model; lets queues filter officers without a join. */
  staffRole: UserRole;
  stationIds: Types.ObjectId[];
  badgeNumber: string;
  rank?: string;
  dutyStatus: DutyStatus;
  lastLocation?: GeoPoint;
  lastLocationAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type PoliceOfficerDocument = HydratedDocument<IPoliceOfficer>;

const policeOfficerSchema = new Schema<IPoliceOfficer>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    staffRole: { type: String, enum: POLICE_ROLES },
    stationIds: {
      type: [{ type: Schema.Types.ObjectId, ref: 'PoliceStation' }],
      validate: [
        {
          validator: (ids: unknown[]) => ids.length >= 1,
          message: 'at least one station is required',
        },
        {
          validator: (ids: Types.ObjectId[]) => new Set(ids.map(String)).size === ids.length,
          message: 'stationIds must not contain duplicates',
        },
      ],
    },
    badgeNumber: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      minlength: 2,
      maxlength: 30,
    },
    rank: { type: String, trim: true, maxlength: 60 },
    dutyStatus: { type: String, enum: DUTY_STATUSES, default: 'off_duty' },
    lastLocation: { type: pointSchema, default: undefined },
    lastLocationAt: Date,
  },
  { timestamps: true },
);

policeOfficerSchema.index({ user: 1 }, { unique: true });
policeOfficerSchema.index({ badgeNumber: 1 }, { unique: true });
policeOfficerSchema.index({ stationIds: 1, staffRole: 1, dutyStatus: 1 }); // "who is on duty at station X"
policeOfficerSchema.index({ lastLocation: '2dsphere' });

policeOfficerSchema.pre('validate', async function () {
  if (this.dutyStatus !== 'on_duty') {
    this.lastLocation = undefined;
    this.lastLocationAt = undefined;
  } else if (this.lastLocation && !this.lastLocationAt) {
    this.lastLocationAt = new Date();
  }

  if (this.isNew || this.isModified('user')) {
    const user = await UserModel.findById(this.user).select('role').lean();
    if (!user) this.invalidate('user', 'user does not exist');
    else if (!POLICE_ROLES.includes(user.role))
      this.invalidate('user', 'user must hold a police role');
    else this.staffRole = user.role;
  }
});

jsonTransformPlugin(policeOfficerSchema);

export const PoliceOfficerModel = model<IPoliceOfficer>('PoliceOfficer', policeOfficerSchema);
