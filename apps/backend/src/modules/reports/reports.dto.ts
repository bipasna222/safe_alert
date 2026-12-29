import { z } from 'zod';
import { geoPointSchema, isoDate, mediaItemSchema, objectId } from '../../openapi/schemas.js';
import type { GeoPoint } from '../common/geojson.schema.js';
import type { MediaItem } from '../common/media.schema.js';
import type { ICaseUpdate } from '../police/caseUpdate.model.js';
import { POLICE_CASE_CATEGORIES, type IPoliceCase } from '../police/policeCase.model.js';
import {
  CITIZEN_CASE_STATUS,
  CITIZEN_CASE_STATUSES,
  CITIZEN_DISASTER_STATUS,
  CITIZEN_DISASTER_STATUSES,
} from './citizenVocabulary.js';
import {
  DISASTER_CATEGORIES,
  LOCATION_SOURCES,
  SELF_SEVERITIES,
  type IDisasterReport,
} from './disasterReport.model.js';
import type { Types } from 'mongoose';

/**
 * Citizen-facing report views. A citizen sees their OWN report, in controlled wording. These
 * shapes deliberately omit: officer or reviewer identities, internal notes, station, queue
 * priority and every internal status.
 */

export const citizenTimelineEntrySchema = z.object({
  id: objectId,
  status: z
    .string()
    .optional()
    .meta({ description: 'Citizen-facing status this entry moved the report to' }),
  message: z.string().meta({ example: 'A responder has been assigned.' }),
  createdAt: isoDate,
});

const common = {
  id: objectId,
  description: z.string(),
  incidentLocation: geoPointSchema.meta({
    description: 'The point you reported; not an affected area',
  }),
  accuracyMeters: z.number().optional(),
  locationSource: z.enum(LOCATION_SOURCES),
  address: z.string().optional(),
  media: z.array(mediaItemSchema),
  createdAt: isoDate,
  updatedAt: isoDate,
  timeline: z
    .array(citizenTimelineEntrySchema)
    .optional()
    .meta({ description: 'Only on the detail endpoint' }),
};

export const citizenDisasterReportSchema = z
  .object({
    ...common,
    kind: z.literal('disaster'),
    category: z.enum(DISASTER_CATEGORIES),
    selfSeverity: z.enum(SELF_SEVERITIES).optional(),
    status: z.enum(CITIZEN_DISASTER_STATUSES),
    canCancel: z.boolean(),
    canRespond: z
      .boolean()
      .meta({ description: 'True while officials are waiting for more information from you' }),
  })
  .meta({ id: 'MyDisasterReport' });

export const citizenPoliceReportSchema = z
  .object({
    ...common,
    kind: z.literal('police'),
    caseNumber: z.string().meta({ example: 'PC-2026-000123' }),
    category: z.enum(POLICE_CASE_CATEGORIES),
    isSos: z.boolean(),
    status: z.enum(CITIZEN_CASE_STATUSES),
  })
  .meta({ id: 'MyPoliceReport' });

type TimelineRow = Pick<ICaseUpdate, 'toStatus' | 'note' | 'createdAt'> & { _id: Types.ObjectId };

export function toCitizenTimeline(
  rows: TimelineRow[],
  mapStatus: (raw: string) => string | undefined,
): z.output<typeof citizenTimelineEntrySchema>[] {
  return rows
    .filter((row) => row.note)
    .map((row) => {
      const status = row.toStatus ? mapStatus(row.toStatus) : undefined;
      return {
        id: String(row._id),
        ...(status ? { status } : {}),
        message: row.note as string,
        createdAt: row.createdAt.toISOString(),
      };
    });
}

interface Shared {
  _id: Types.ObjectId;
  description: string;
  incidentLocation: GeoPoint;
  accuracyMeters?: number | undefined;
  locationSource: (typeof LOCATION_SOURCES)[number];
  address?: string | undefined;
  media: MediaItem[];
  createdAt: Date;
  updatedAt: Date;
}

const sharedFields = (doc: Shared, timeline?: z.output<typeof citizenTimelineEntrySchema>[]) => ({
  id: String(doc._id),
  description: doc.description,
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
  createdAt: doc.createdAt.toISOString(),
  updatedAt: doc.updatedAt.toISOString(),
  ...(timeline ? { timeline } : {}),
});

export function toCitizenDisasterReport(
  doc: IDisasterReport & { _id: Types.ObjectId },
  timeline?: z.output<typeof citizenTimelineEntrySchema>[],
): z.output<typeof citizenDisasterReportSchema> {
  return {
    ...sharedFields(doc, timeline),
    kind: 'disaster',
    category: doc.category,
    ...(doc.selfSeverity ? { selfSeverity: doc.selfSeverity } : {}),
    status: CITIZEN_DISASTER_STATUS[doc.status],
    canCancel: doc.status === 'submitted' || doc.status === 'needs_info',
    canRespond: doc.status === 'needs_info',
  };
}

export function toCitizenPoliceReport(
  doc: IPoliceCase & { _id: Types.ObjectId },
  timeline?: z.output<typeof citizenTimelineEntrySchema>[],
): z.output<typeof citizenPoliceReportSchema> {
  return {
    ...sharedFields(doc, timeline),
    kind: 'police',
    caseNumber: doc.caseNumber,
    category: doc.category,
    isSos: doc.isSos,
    status: CITIZEN_CASE_STATUS[doc.status],
  };
}
