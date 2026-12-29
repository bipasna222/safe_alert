import type { Types } from 'mongoose';
import { ForbiddenError } from '../../errors/AppError.js';
import { PoliceOfficerModel } from './policeOfficer.model.js';

/**
 * Row-level scope for police staff: the stations whose cases a user may touch.
 * A police account without a profile has no scope and therefore no access to any case.
 */
export async function getStationScope(userId: Types.ObjectId): Promise<Types.ObjectId[]> {
  const profile = await PoliceOfficerModel.findOne({ user: userId }).select('stationIds').lean();
  if (!profile || profile.stationIds.length === 0) {
    throw new ForbiddenError(
      'Your account is not assigned to any police station',
      'NO_STATION_SCOPE',
    );
  }
  return profile.stationIds;
}

export const includesId = (ids: readonly Types.ObjectId[], id: Types.ObjectId | string): boolean =>
  ids.some((candidate) => String(candidate) === String(id));
