import { z } from 'zod';
import { geoPointSchema, isoDate, objectId } from '../../openapi/schemas.js';
import { STATION_STATUSES, type IPoliceStation } from './policeStation.model.js';
import type { Types } from 'mongoose';

export const stationSchema = z
  .object({
    id: objectId,
    name: z.string().meta({ example: 'Bagbazar Police Station' }),
    code: z.string().meta({ example: 'KTM-BAG-01' }),
    districtCode: z.string().meta({ example: 'KTM' }),
    address: z.string().optional(),
    phone: z.string().optional(),
    location: geoPointSchema,
    hasJurisdiction: z.boolean().meta({ description: 'Whether a routing polygon is defined' }),
    jurisdiction: z
      .object({ type: z.enum(['Polygon', 'MultiPolygon']), coordinates: z.array(z.unknown()) })
      .optional()
      .meta({ description: 'Only on the detail endpoint' }),
    status: z.enum(STATION_STATUSES),
    createdAt: isoDate,
  })
  .meta({ id: 'Station' });

export function toStationDto(
  station: IPoliceStation & { _id: Types.ObjectId },
  options: { withJurisdiction?: boolean } = {},
): z.output<typeof stationSchema> {
  return {
    id: String(station._id),
    name: station.name,
    code: station.code,
    districtCode: station.districtCode,
    ...(station.address ? { address: station.address } : {}),
    ...(station.phone ? { phone: station.phone } : {}),
    location: station.location,
    hasJurisdiction: Boolean(station.jurisdiction),
    ...(options.withJurisdiction && station.jurisdiction
      ? { jurisdiction: station.jurisdiction }
      : {}),
    status: station.status,
    createdAt: station.createdAt.toISOString(),
  };
}
