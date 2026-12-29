import { z } from 'zod';
import { geoPointSchema, isoDate, mediaItemSchema, objectId } from '../../openapi/schemas.js';
import type { ICaseUpdate } from '../police/caseUpdate.model.js';
import { CASE_UPDATE_TYPES, UPDATE_VISIBILITIES } from '../police/caseUpdate.model.js';
import {
  DISASTER_CATEGORIES,
  DISASTER_REPORT_STATUSES,
  LOCATION_SOURCES,
  SELF_SEVERITIES,
  type IDisasterReport,
} from '../reports/disasterReport.model.js';
import { USER_ROLES } from '../users/user.constants.js';
import type { Types } from 'mongoose';

/**
 * Staff view of timeline entries (shared by government and police). The author's id is shown
 * only for STAFF authors; a citizen author is just `{ role: 'citizen' }`, so a timeline can
 * never be used to identify the reporter.
 */
export const staffTimelineEntrySchema = z
  .object({
    id: objectId,
    type: z.enum(CASE_UPDATE_TYPES),
    author: z.object({ role: z.enum(USER_ROLES), id: objectId.optional() }).optional(),
    fromStatus: z.string().optional(),
    toStatus: z.string().optional(),
    note: z.string().optional(),
    visibility: z
      .enum(UPDATE_VISIBILITIES)
      .meta({ description: '`reporter` entries are also shown to the citizen' }),
    location: geoPointSchema.optional(),
    createdAt: isoDate,
  })
  .meta({ id: 'TimelineEntry' });

type TimelineRow = Pick<
  ICaseUpdate,
  | 'type'
  | 'authorRole'
  | 'fromStatus'
  | 'toStatus'
  | 'note'
  | 'visibility'
  | 'location'
  | 'createdAt'
> & {
  _id: Types.ObjectId;
  author?: Types.ObjectId | undefined;
};

export function toStaffTimeline(rows: TimelineRow[]): z.output<typeof staffTimelineEntrySchema>[] {
  return rows.map((row) => ({
    id: String(row._id),
    type: row.type,
    ...(row.authorRole
      ? {
          author: {
            role: row.authorRole,
            ...(row.authorRole !== 'citizen' && row.author ? { id: String(row.author) } : {}),
          },
        }
      : {}),
    ...(row.fromStatus ? { fromStatus: row.fromStatus } : {}),
    ...(row.toStatus ? { toStatus: row.toStatus } : {}),
    ...(row.note ? { note: row.note } : {}),
    visibility: row.visibility,
    ...(row.location ? { location: row.location } : {}),
    createdAt: row.createdAt.toISOString(),
  }));
}

export const govReportSchema = z
  .object({
    id: objectId,
    category: z.enum(DISASTER_CATEGORIES),
    description: z.string(),
    selfSeverity: z.enum(SELF_SEVERITIES).optional(),
    incidentLocation: geoPointSchema.meta({
      description: 'The REPORTED point — not an affected area',
    }),
    accuracyMeters: z.number().optional(),
    locationSource: z.enum(LOCATION_SOURCES),
    address: z.string().optional(),
    media: z.array(mediaItemSchema),
    status: z.enum(DISASTER_REPORT_STATUSES),
    reporterPseudonym: z.string().meta({
      example: 'Citizen-9F3A1C0B27',
      description: 'Stable anonymous handle. Contact details need an audited reveal.',
    }),
    reviewedAt: isoDate.optional(),
    reviewNote: z.string().optional(),
    rejectionReason: z.string().optional(),
    duplicateOf: objectId.optional(),
    createdAt: isoDate,
    updatedAt: isoDate,
    timeline: z
      .array(staffTimelineEntrySchema)
      .optional()
      .meta({ description: 'Only on the detail endpoint' }),
  })
  .meta({ id: 'GovReport' });

export function toGovReport(
  doc: IDisasterReport & { _id: Types.ObjectId },
  timeline?: z.output<typeof staffTimelineEntrySchema>[],
): z.output<typeof govReportSchema> {
  return {
    id: String(doc._id),
    category: doc.category,
    description: doc.description,
    ...(doc.selfSeverity ? { selfSeverity: doc.selfSeverity } : {}),
    incidentLocation: doc.incidentLocation,
    ...(doc.accuracyMeters === undefined ? {} : { accuracyMeters: doc.accuracyMeters }),
    locationSource: doc.locationSource,
    ...(doc.address ? { address: doc.address } : {}),
    media: doc.media.map((m) => ({
      kind: m.kind,
      publicId: m.publicId,
      secureUrl: m.secureUrl,
      ...(m.format ? { format: m.format } : {}),
      ...(m.bytes ? { bytes: m.bytes } : {}),
      ...(m.durationSeconds === undefined ? {} : { durationSeconds: m.durationSeconds }),
    })),
    status: doc.status,
    reporterPseudonym: doc.reporterPseudonym,
    ...(doc.reviewedAt ? { reviewedAt: doc.reviewedAt.toISOString() } : {}),
    ...(doc.reviewNote ? { reviewNote: doc.reviewNote } : {}),
    ...(doc.rejectionReason ? { rejectionReason: doc.rejectionReason } : {}),
    ...(doc.duplicateOf ? { duplicateOf: String(doc.duplicateOf) } : {}),
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
    ...(timeline ? { timeline } : {}),
  };
}

export const revealedContactSchema = z
  .object({
    displayName: z.string(),
    phone: z.string().optional(),
    email: z.string().optional(),
    language: z.enum(['ne', 'en']),
  })
  .meta({
    id: 'RevealedContact',
    description: 'Private. Returned only by the audited reveal actions; never cached.',
  });
