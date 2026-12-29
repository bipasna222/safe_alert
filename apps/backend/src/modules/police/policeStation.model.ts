import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import {
  pointSchema,
  polygonalGeometrySchema,
  polygonalGeometryValidator,
  type GeoPoint,
} from '../common/geojson.schema.js';
import { jsonTransformPlugin } from '../common/plugins.js';
import type { PolygonalGeometry } from '../../utils/geo.js';

/**
 * Police station: the unit that cases are routed to.
 *
 * `location` (Point) is used for nearest-station fallback routing ($geoNear).
 * `jurisdiction` (polygon, optional) is used for primary routing ($geoIntersects). Routing a
 * *case* by an incident point is fine; it is a work-assignment decision, not an alert
 * audience (GR-2 concerns alerts).
 */

export const STATION_STATUSES = ['active', 'inactive'] as const;

export interface IPoliceStation {
  name: string;
  /** Short unique code, e.g. "KTM-BAG-01". */
  code: string;
  districtCode: string;
  address?: string;
  phone?: string;
  location: GeoPoint;
  jurisdiction?: PolygonalGeometry;
  status: (typeof STATION_STATUSES)[number];
  createdBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export type PoliceStationDocument = HydratedDocument<IPoliceStation>;

const policeStationSchema = new Schema<IPoliceStation>(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
    code: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      match: [
        /^[A-Z0-9][A-Z0-9-]{2,23}$/,
        'code must be 3–24 characters: letters, digits and hyphens',
      ],
    },
    districtCode: { type: String, required: true, trim: true, maxlength: 20 },
    address: { type: String, trim: true, maxlength: 250 },
    phone: { type: String, trim: true, maxlength: 30 },
    location: { type: pointSchema, required: true },
    jurisdiction: {
      type: polygonalGeometrySchema,
      default: undefined,
      validate: polygonalGeometryValidator,
    },
    status: { type: String, enum: STATION_STATUSES, default: 'active' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

policeStationSchema.index({ code: 1 }, { unique: true });
policeStationSchema.index({ location: '2dsphere' });
policeStationSchema.index({ jurisdiction: '2dsphere' });
policeStationSchema.index({ districtCode: 1, status: 1 });

jsonTransformPlugin(policeStationSchema);

export const PoliceStationModel = model<IPoliceStation>('PoliceStation', policeStationSchema);
