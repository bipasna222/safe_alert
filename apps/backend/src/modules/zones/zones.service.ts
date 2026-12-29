import { trusted, type QueryFilter, type Require_id } from 'mongoose';
import { NotFoundError } from '../../errors/AppError.js';
import { paginate, type Page } from '../../utils/pagination.js';
import { GEODESIC_SEARCH_MARGIN_DEG, containsPoint, type PolygonalGeometry } from '../../utils/geo.js';
import { AffectedAreaModel, type IAffectedArea } from './affectedArea.model.js';
import type { ListActiveZonesQuery } from './zones.validation.js';

/**
 * Public read side of affected areas.
 *
 * Only *approved* areas inside their validity window are visible, and only through the
 * public projection below: no drafter/approver identities, no evidence reports, no review
 * comments. Drafts and pending areas are never reachable from this service.
 */

export interface PublicZone {
  id: string;
  lineage: string;
  version: number;
  title: string;
  description?: string;
  hazardType: IAffectedArea['hazardType'];
  severity: IAffectedArea['severity'];
  geometry: PolygonalGeometry;
  areaKm2: number;
  validFrom: Date;
  validUntil: Date;
  approvedAt: Date;
}

/** Explicit allow-list projection — new private fields stay private by default. */
const PUBLIC_PROJECTION = {
  lineage: 1,
  version: 1,
  title: 1,
  description: 1,
  hazardType: 1,
  severity: 1,
  geometry: 1,
  areaKm2: 1,
  validFrom: 1,
  validUntil: 1,
  approvedAt: 1,
} as const;

function activeFilter(now: Date): QueryFilter<IAffectedArea> {
  return {
    status: 'approved',
    validFrom: trusted({ $lte: now }),
    validUntil: trusted({ $gt: now }),
  };
}

function toPublicZone(doc: Require_id<IAffectedArea>): PublicZone {
  return {
    id: String(doc._id),
    lineage: String(doc.lineage),
    version: doc.version,
    title: doc.title,
    ...(doc.description ? { description: doc.description } : {}),
    hazardType: doc.hazardType,
    severity: doc.severity,
    geometry: doc.geometry,
    areaKm2: doc.areaKm2,
    validFrom: doc.validFrom as Date,
    validUntil: doc.validUntil as Date,
    approvedAt: doc.approvedAt as Date,
  };
}

export async function listActiveZones(
  query: ListActiveZonesQuery,
  now = new Date(),
): Promise<Page<PublicZone>> {
  const filter: QueryFilter<IAffectedArea> = activeFilter(now);
  if (query.hazardType) filter.hazardType = query.hazardType;
  if (query.severity) filter.severity = query.severity;
  if (query.lng !== undefined && query.lat !== undefined) {
    // MongoDB's index treats polygon edges as great-circle arcs, which stray from the edges
    // drawn on the map by up to kilometres on very long edges. So: use the index to find
    // zones NEAR the point (generous box), then decide containment exactly as drawn — the same
    // rule the alert fan-out uses (see densifyForQuery), so "you are in a danger zone" and
    // "you were alerted" never disagree.
    const point: [number, number] = [query.lng, query.lat];
    const m = GEODESIC_SEARCH_MARGIN_DEG;
    const [lng, lat] = point;
    const candidates = await AffectedAreaModel.find({
      ...filter,
      geometry: trusted({
        $geoIntersects: {
          $geometry: {
            type: 'Polygon',
            coordinates: [[[lng - m, lat - m], [lng + m, lat - m], [lng + m, lat + m], [lng - m, lat + m], [lng - m, lat - m]]],
          },
        },
      }),
    })
      .select('_id geometry')
      .lean();
    filter._id = trusted({
      $in: candidates.filter((zone) => containsPoint(zone.geometry, point)).map((zone) => zone._id),
    });
  }

  const page = await paginate(AffectedAreaModel, filter, query, { select: PUBLIC_PROJECTION });
  return { items: page.items.map(toPublicZone), meta: page.meta };
}

export async function getActiveZone(id: string, now = new Date()): Promise<PublicZone> {
  const doc = await AffectedAreaModel.findOne(
    { ...activeFilter(now), _id: id },
    PUBLIC_PROJECTION,
  ).lean<Require_id<IAffectedArea>>();
  // Same response for "does not exist" and "exists but is a draft/expired": no information leak.
  if (!doc) throw new NotFoundError('Active zone not found', 'ZONE_NOT_FOUND');
  return toPublicZone(doc);
}
