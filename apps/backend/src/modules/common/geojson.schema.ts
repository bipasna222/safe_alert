import { Schema } from 'mongoose';
import {
  checkPointCoordinates,
  validatePolygonalGeometry,
  type Position,
  type PolygonalGeometry,
} from '../../utils/geo.js';

/**
 * Reusable GeoJSON sub-schemas.
 *
 * Points (`incident` locations, station and officer positions) and polygons (`jurisdiction`,
 * hazard `geometry`) are kept as separate types on purpose: a *point* can never be promoted
 * to an *area* by accident (SRS GR-1…GR-4).
 */

export interface GeoPoint {
  type: 'Point';
  coordinates: Position;
}

export const pointSchema = new Schema<GeoPoint>(
  {
    type: { type: String, enum: ['Point'], required: true, default: 'Point' },
    coordinates: {
      type: [Number],
      required: true,
      // No implicit `[]`: an absent location must stay absent, not become an invalid point.
      default: undefined,
      validate: {
        validator: (value: unknown) => checkPointCoordinates(value) === null,
        message: (props: { value: unknown }) =>
          checkPointCoordinates(props.value) ?? 'invalid coordinates',
      },
    },
  },
  { _id: false },
);

export const polygonalGeometrySchema = new Schema<PolygonalGeometry>(
  {
    type: { type: String, enum: ['Polygon', 'MultiPolygon'], required: true },
    // Nested coordinate arrays differ between Polygon and MultiPolygon, so they are stored as
    // Mixed and validated structurally (see validatePolygonalGeometry).
    coordinates: { type: Schema.Types.Mixed, required: true },
  },
  { _id: false },
);

/** Validator for a `polygonalGeometrySchema` path; reports every problem found. */
export const polygonalGeometryValidator = {
  validator: (value: unknown) => validatePolygonalGeometry(toPlain(value)).valid,
  message: (props: { value: unknown }) =>
    `Invalid geometry: ${validatePolygonalGeometry(toPlain(props.value)).errors.join('; ')}`,
};

/** Mongoose hands validators a subdocument; geometry helpers want plain objects. */
export function toPlain(value: unknown): unknown {
  if (value && typeof (value as { toObject?: unknown }).toObject === 'function') {
    return (value as { toObject: () => unknown }).toObject();
  }
  return value;
}

export function point(longitude: number, latitude: number): GeoPoint {
  return { type: 'Point', coordinates: [longitude, latitude] };
}
