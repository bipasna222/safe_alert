import { trusted, type QueryFilter, type Types } from 'mongoose';
import type { z } from 'zod';
import type { AuthContext } from '../../middleware/authenticate.js';
import { ConflictError, NotFoundError, ValidationError } from '../../errors/AppError.js';
import { checkPointCoordinates } from '../../utils/geo.js';
import { paginate } from '../../utils/pagination.js';
import { UserModel } from '../users/user.model.js';
import { AssignmentModel } from './assignment.model.js';
import type { officerSchema } from './cases.dto.js';
import type { dutyBodySchema, listOfficersQuerySchema } from './cases.validation.js';
import { PoliceOfficerModel, type IPoliceOfficer } from './policeOfficer.model.js';
import { getStationScope, includesId } from './scope.js';

type OfficerDto = z.output<typeof officerSchema>;
type ProfileRow = IPoliceOfficer & { _id: Types.ObjectId };

async function toOfficerDtos(
  profiles: ProfileRow[],
  options: { includeLocation: boolean },
): Promise<OfficerDto[]> {
  const userIds = profiles.map((p) => p.user);
  const [users, counts] = await Promise.all([
    UserModel.find({ _id: trusted({ $in: userIds }) })
      .select('displayName')
      .lean(),
    AssignmentModel.aggregate<{ _id: Types.ObjectId; active: number; primary: number }>([
      { $match: { officer: { $in: userIds }, isActive: true } },
      {
        $group: {
          _id: '$officer',
          active: { $sum: 1 },
          primary: { $sum: { $cond: [{ $eq: ['$role', 'primary'] }, 1, 0] } },
        },
      },
    ]),
  ]);
  return profiles.map((profile) => {
    const tally = counts.find((c) => String(c._id) === String(profile.user));
    const activeAssignments = tally?.active ?? 0;
    return {
      id: String(profile.user),
      displayName: users.find((u) => String(u._id) === String(profile.user))?.displayName ?? '',
      badgeNumber: profile.badgeNumber,
      ...(profile.rank ? { rank: profile.rank } : {}),
      stationIds: profile.stationIds.map(String),
      dutyStatus: profile.dutyStatus,
      activeAssignments,
      available: profile.dutyStatus === 'on_duty' && (tally?.primary ?? 0) === 0,
      ...(options.includeLocation && profile.dutyStatus === 'on_duty' && profile.lastLocation
        ? {
            lastLocation: profile.lastLocation,
            ...(profile.lastLocationAt
              ? { lastLocationAt: profile.lastLocationAt.toISOString() }
              : {}),
          }
        : {}),
    };
  });
}

/**
 * Officer availability for dispatchers, and duty status for the officers themselves.
 *
 * Privacy: an officer's position exists only while they are on duty (going off duty erases it,
 * see the model) and is returned only to dispatchers/admins of the officer's own stations.
 * Citizens never see any officer location.
 */
export const officersService = {
  async list(auth: AuthContext, query: z.output<typeof listOfficersQuerySchema>) {
    const scope = await getStationScope(auth.userId);
    if (query.stationId && !includesId(scope, query.stationId)) {
      return {
        items: [],
        meta: {
          limit: query.limit,
          count: 0,
          hasMore: false,
          nextCursor: null,
          sortBy: query.sortBy,
          order: query.order,
        },
      };
    }
    const filter: QueryFilter<IPoliceOfficer> = {
      staffRole: 'police_officer',
      stationIds: query.stationId ? query.stationId : trusted({ $in: scope }),
    };
    if (query.dutyStatus) filter.dutyStatus = query.dutyStatus;
    if (query.available === 'true') {
      const busy = await AssignmentModel.distinct('officer', { isActive: true, role: 'primary' });
      filter.dutyStatus = 'on_duty';
      filter.user = trusted({ $nin: busy });
    }
    const page = await paginate(PoliceOfficerModel, filter, query);
    const items = await toOfficerDtos(page.items, { includeLocation: true });
    // `available=false` is the complement; apply after the fact (rare, small pages).
    return {
      items: query.available === 'false' ? items.filter((o) => !o.available) : items,
      meta: page.meta,
    };
  },

  /** The officer's own record, including the position they last shared (theirs to see). */
  async getOwnDuty(auth: AuthContext) {
    const profile = await PoliceOfficerModel.findOne({ user: auth.userId }).lean();
    if (!profile) throw new NotFoundError('You have no police profile', 'NO_POLICE_PROFILE');
    const [dto] = await toOfficerDtos([profile], { includeLocation: true });
    return dto as OfficerDto;
  },

  async updateOwnDuty(auth: AuthContext, input: z.output<typeof dutyBodySchema>) {
    const profile = await PoliceOfficerModel.findOne({ user: auth.userId });
    if (!profile) throw new NotFoundError('You have no police profile', 'NO_POLICE_PROFILE');

    if (input.dutyStatus !== 'on_duty') {
      const active = await AssignmentModel.countDocuments({ officer: auth.userId, isActive: true });
      if (active > 0) {
        throw new ConflictError(
          'Hand over or finish your active cases before going off duty',
          'HAS_ACTIVE_ASSIGNMENTS',
          { activeAssignments: active },
        );
      }
    }
    if (input.location) {
      if (input.dutyStatus !== 'on_duty') {
        throw new ValidationError('A location can only be reported while on duty', [
          {
            location: 'body',
            path: 'location',
            message: 'only allowed when dutyStatus is on_duty',
            code: 'custom',
          },
        ]);
      }
      const problem = checkPointCoordinates([input.location.longitude, input.location.latitude]);
      if (problem)
        throw new ValidationError(problem, [
          { location: 'body', path: 'location.longitude', message: problem, code: 'custom' },
        ]);
      profile.lastLocation = {
        type: 'Point',
        coordinates: [input.location.longitude, input.location.latitude],
      };
      profile.lastLocationAt = new Date();
    }
    profile.dutyStatus = input.dutyStatus; // the model erases the stored position when not on duty
    await profile.save();
    const [dto] = await toOfficerDtos([profile.toObject()], { includeLocation: false });
    return dto as OfficerDto;
  },
};
