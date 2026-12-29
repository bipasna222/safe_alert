import { trusted, type QueryFilter } from 'mongoose';
import type { z } from 'zod';
import type { AuthContext } from '../../middleware/authenticate.js';
import { ConflictError, NotFoundError } from '../../errors/AppError.js';
import { paginate } from '../../utils/pagination.js';
import { recordAudit, auditRequest } from '../audit/audit.service.js';
import { PoliceCaseModel } from './policeCase.model.js';
import { PoliceStationModel, type IPoliceStation } from './policeStation.model.js';
import { getStationScope, includesId } from './scope.js';
import { toStationDto } from './stations.dto.js';
import type {
  createStationBodySchema,
  listStationsQuerySchema,
  updateStationBodySchema,
} from './stations.validation.js';

type Meta = { ip?: string; userAgent?: string; requestId?: string };
const toPoint = (p: { longitude: number; latitude: number }) => ({
  type: 'Point' as const,
  coordinates: [p.longitude, p.latitude] as [number, number],
});

export const stationsService = {
  async create(auth: AuthContext, input: z.output<typeof createStationBodySchema>, meta: Meta) {
    const station = await PoliceStationModel.create({
      name: input.name,
      code: input.code,
      districtCode: input.districtCode,
      ...(input.address ? { address: input.address } : {}),
      ...(input.phone ? { phone: input.phone } : {}),
      location: toPoint(input.location),
      ...(input.jurisdiction ? { jurisdiction: input.jurisdiction } : {}),
      createdBy: auth.userId,
    });
    await recordAudit({
      action: 'station.create',
      actor: { id: auth.userId, role: auth.role },
      target: { type: 'PoliceStation', id: station._id },
      summary: `Created station ${station.code}`,
      request: auditRequest(meta),
    });
    return toStationDto(station, { withJurisdiction: true });
  },

  async list(query: z.output<typeof listStationsQuerySchema>) {
    const filter: QueryFilter<IPoliceStation> = {};
    if (query.districtCode) filter.districtCode = query.districtCode;
    if (query.status) filter.status = query.status;
    const page = await paginate(PoliceStationModel, filter, query, { select: { jurisdiction: 0 } });
    return {
      items: page.items.map((s) => toStationDto({ ...s, jurisdiction: undefined })),
      meta: page.meta,
    };
  },

  async get(id: string) {
    const station = await PoliceStationModel.findById(id);
    if (!station) throw new NotFoundError('Station not found', 'STATION_NOT_FOUND');
    return toStationDto(station, { withJurisdiction: true });
  },

  async update(
    auth: AuthContext,
    id: string,
    input: z.output<typeof updateStationBodySchema>,
    meta: Meta,
  ) {
    const station = await PoliceStationModel.findById(id);
    if (!station) throw new NotFoundError('Station not found', 'STATION_NOT_FOUND');
    // A police admin manages only their own stations; the government admin may manage any.
    if (
      auth.role === 'police_admin' &&
      !includesId(await getStationScope(auth.userId), station._id)
    ) {
      throw new NotFoundError('Station not found', 'STATION_NOT_FOUND');
    }
    if (input.name !== undefined) station.name = input.name;
    if (input.address !== undefined) station.address = input.address;
    if (input.phone !== undefined) station.phone = input.phone;
    if (input.location) station.location = toPoint(input.location);
    if (input.jurisdiction) station.jurisdiction = input.jurisdiction;
    if (input.status) {
      if (input.status === 'inactive' && station.status === 'active') {
        const open = await PoliceCaseModel.countDocuments({
          station: station._id,
          status: trusted({ $nin: ['closed', 'rejected'] }),
        });
        if (open > 0)
          throw new ConflictError('The station still has open cases', 'STATION_HAS_OPEN_CASES', {
            openCases: open,
          });
      }
      station.status = input.status;
    }
    await station.save();
    await recordAudit({
      action: 'station.update',
      actor: { id: auth.userId, role: auth.role },
      target: { type: 'PoliceStation', id: station._id },
      summary: `Updated station ${station.code} (${Object.keys(input).join(', ')})`,
      request: auditRequest(meta),
    });
    return toStationDto(station, { withJurisdiction: true });
  },
};
