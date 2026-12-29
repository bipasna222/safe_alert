import { z } from 'zod';
import { isoDate, objectId } from '../../openapi/schemas.js';
import { DISASTER_CATEGORIES } from '../reports/disasterReport.model.js';
import { AREA_SEVERITIES, AREA_STATUSES, type IAffectedArea } from './affectedArea.model.js';
import type { Types } from 'mongoose';

const person = z.object({ id: objectId, name: z.string(), role: z.string() });

export const zoneAdminSchema = z
  .object({
    id: objectId,
    lineage: objectId,
    version: z.number().int(),
    supersedes: objectId.optional(),
    title: z.string(),
    description: z.string().optional(),
    hazardType: z.enum(DISASTER_CATEGORIES),
    severity: z.enum(AREA_SEVERITIES),
    geometry: z
      .object({ type: z.enum(['Polygon', 'MultiPolygon']), coordinates: z.array(z.unknown()) })
      .optional()
      .meta({
        description: 'Only when `includeGeometry=true` (and always on the detail endpoint)',
      }),
    areaKm2: z.number(),
    status: z.enum(AREA_STATUSES),
    effectiveStatus: z
      .enum([...AREA_STATUSES, 'expired'] as [string, ...string[]])
      .meta({
        description: '`status`, except an approved zone whose validity ended reads `expired`',
      }),
    validFrom: isoDate.optional(),
    validUntil: isoDate.optional(),
    draftedBy: person.optional(),
    submittedAt: isoDate.optional(),
    approvedBy: person.optional(),
    approvedAt: isoDate.optional(),
    returnComment: z.string().optional(),
    liftedAt: isoDate.optional(),
    liftReason: z.string().optional(),
    evidenceReports: z.array(objectId),
    createdAt: isoDate,
    updatedAt: isoDate,
  })
  .meta({ id: 'ZoneAdmin' });

type People = Map<string, { name: string; role: string }>;
type ZoneRow = IAffectedArea & { _id: Types.ObjectId };

export function toZoneAdmin(
  zone: ZoneRow,
  people: People,
  now: Date,
  options: { geometry: boolean },
): z.output<typeof zoneAdminSchema> {
  const who = (id?: Types.ObjectId) => {
    const found = id ? people.get(String(id)) : undefined;
    return id
      ? { id: String(id), name: found?.name ?? 'Unknown', role: found?.role ?? '' }
      : undefined;
  };
  const drafted = who(zone.draftedBy);
  const approved = who(zone.approvedBy);
  const expired =
    zone.status === 'approved' && zone.validUntil !== undefined && zone.validUntil <= now;
  return {
    id: String(zone._id),
    lineage: String(zone.lineage),
    version: zone.version,
    ...(zone.supersedes ? { supersedes: String(zone.supersedes) } : {}),
    title: zone.title,
    ...(zone.description ? { description: zone.description } : {}),
    hazardType: zone.hazardType,
    severity: zone.severity,
    ...(options.geometry ? { geometry: zone.geometry } : {}),
    areaKm2: zone.areaKm2,
    status: zone.status,
    effectiveStatus: expired ? 'expired' : zone.status,
    ...(zone.validFrom ? { validFrom: zone.validFrom.toISOString() } : {}),
    ...(zone.validUntil ? { validUntil: zone.validUntil.toISOString() } : {}),
    ...(drafted ? { draftedBy: drafted } : {}),
    ...(zone.submittedAt ? { submittedAt: zone.submittedAt.toISOString() } : {}),
    ...(approved ? { approvedBy: approved } : {}),
    ...(zone.approvedAt ? { approvedAt: zone.approvedAt.toISOString() } : {}),
    ...(zone.returnComment ? { returnComment: zone.returnComment } : {}),
    ...(zone.liftedAt ? { liftedAt: zone.liftedAt.toISOString() } : {}),
    ...(zone.liftReason ? { liftReason: zone.liftReason } : {}),
    evidenceReports: zone.evidenceReports.map(String),
    createdAt: zone.createdAt.toISOString(),
    updatedAt: zone.updatedAt.toISOString(),
  };
}
