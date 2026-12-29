import { trusted, type Types } from 'mongoose';
import { ServiceUnavailableError } from '../../errors/AppError.js';
import type { GeoPoint } from '../common/geojson.schema.js';
import { PoliceStationModel } from './policeStation.model.js';

/** How far from a station an incident may be and still be routed to it by distance. */
const MAX_FALLBACK_DISTANCE_METERS = 150_000;

export interface RoutingResult {
  station: Types.ObjectId;
  method: 'jurisdiction' | 'nearest';
}

/**
 * Chooses the police station that should receive a case, from the incident POINT.
 *
 * 1. the active station whose jurisdiction polygon contains the point;
 * 2. otherwise the nearest active station within 150 km.
 *
 * This routes work to people. It does not define an affected area and it never feeds alert
 * targeting (SRS GR-2): the point is used, then forgotten as geometry.
 */
export async function routeToStation(incident: GeoPoint): Promise<RoutingResult> {
  const owning = await PoliceStationModel.findOne({
    status: 'active',
    jurisdiction: trusted({ $geoIntersects: { $geometry: incident } }),
  })
    .select('_id')
    .lean();
  if (owning) return { station: owning._id, method: 'jurisdiction' };

  const nearest = await PoliceStationModel.findOne({
    status: 'active',
    location: trusted({
      $near: { $geometry: incident, $maxDistance: MAX_FALLBACK_DISTANCE_METERS },
    }),
  })
    .select('_id')
    .lean();
  if (nearest) return { station: nearest._id, method: 'nearest' };

  throw new ServiceUnavailableError(
    'No police station is available for this location. Please call the emergency number.',
    'NO_STATION_AVAILABLE',
  );
}
