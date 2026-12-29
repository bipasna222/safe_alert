import { z } from 'zod';
import { geoPointSchema, isoDate, mediaItemSchema, objectId } from '../../openapi/schemas.js';
import { staffTimelineEntrySchema } from '../government/govReports.dto.js';
import { LOCATION_SOURCES } from '../reports/disasterReport.model.js';
import { ASSIGNMENT_ROLES, ASSIGNMENT_STATUSES, type IAssignment } from './assignment.model.js';
import {
  CASE_PRIORITIES,
  CASE_SOURCES,
  CASE_STATUSES,
  OUTCOME_CODES,
  POLICE_CASE_CATEGORIES,
  type IPoliceCase,
} from './policeCase.model.js';
import type { Types } from 'mongoose';

export const caseAssignmentSchema = z
  .object({
    id: objectId,
    officerId: objectId,
    officerName: z.string().optional(),
    badgeNumber: z.string().optional(),
    role: z.enum(ASSIGNMENT_ROLES),
    status: z.enum(ASSIGNMENT_STATUSES),
    assignedAt: isoDate,
    acknowledgedAt: isoDate.optional(),
    declinedReason: z.string().optional(),
  })
  .meta({ id: 'CaseAssignment' });

export const policeCaseSchema = z
  .object({
    id: objectId,
    caseNumber: z.string().meta({ example: 'PC-2026-000123' }),
    stationId: objectId,
    source: z.enum(CASE_SOURCES),
    category: z.enum(POLICE_CASE_CATEGORIES),
    priority: z.enum(CASE_PRIORITIES),
    status: z.enum(CASE_STATUSES),
    isSos: z.boolean(),
    reporterPseudonym: z
      .string()
      .optional()
      .meta({ description: 'Contact details need an audited reveal' }),
    description: z.string(),
    incidentLocation: geoPointSchema.meta({ description: 'The REPORTED point' }),
    accuracyMeters: z.number().optional(),
    locationSource: z.enum(LOCATION_SOURCES),
    address: z.string().optional(),
    media: z.array(mediaItemSchema),
    ackDeadlineAt: isoDate.optional(),
    resolvedAt: isoDate.optional(),
    outcomeCode: z.enum(OUTCOME_CODES).optional(),
    createdAt: isoDate,
    updatedAt: isoDate,
    assignments: z
      .array(caseAssignmentSchema)
      .optional()
      .meta({ description: 'Only on the detail endpoint' }),
    timeline: z
      .array(staffTimelineEntrySchema)
      .optional()
      .meta({ description: 'Only on the detail endpoint' }),
  })
  .meta({ id: 'PoliceCase' });

export type PoliceCaseDto = z.output<typeof policeCaseSchema>;

export function toPoliceCase(
  doc: IPoliceCase & { _id: Types.ObjectId },
  extra: { assignments?: PoliceCaseDto['assignments']; timeline?: PoliceCaseDto['timeline'] } = {},
): PoliceCaseDto {
  return {
    id: String(doc._id),
    caseNumber: doc.caseNumber,
    stationId: String(doc.station),
    source: doc.source,
    category: doc.category,
    priority: doc.priority,
    status: doc.status,
    isSos: doc.isSos,
    ...(doc.reporterPseudonym ? { reporterPseudonym: doc.reporterPseudonym } : {}),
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
    ...(doc.ackDeadlineAt ? { ackDeadlineAt: doc.ackDeadlineAt.toISOString() } : {}),
    ...(doc.resolvedAt ? { resolvedAt: doc.resolvedAt.toISOString() } : {}),
    ...(doc.outcomeCode ? { outcomeCode: doc.outcomeCode } : {}),
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
    ...(extra.assignments ? { assignments: extra.assignments } : {}),
    ...(extra.timeline ? { timeline: extra.timeline } : {}),
  };
}

export function toCaseAssignment(
  row: IAssignment & { _id: Types.ObjectId },
  officer?: { displayName?: string; badgeNumber?: string },
): z.output<typeof caseAssignmentSchema> {
  return {
    id: String(row._id),
    officerId: String(row.officer),
    ...(officer?.displayName ? { officerName: officer.displayName } : {}),
    ...(officer?.badgeNumber ? { badgeNumber: officer.badgeNumber } : {}),
    role: row.role,
    status: row.status,
    assignedAt: row.assignedAt.toISOString(),
    ...(row.acknowledgedAt ? { acknowledgedAt: row.acknowledgedAt.toISOString() } : {}),
    ...(row.declinedReason ? { declinedReason: row.declinedReason } : {}),
  };
}

export const officerSchema = z
  .object({
    id: objectId.meta({ description: 'The officer’s user id' }),
    displayName: z.string(),
    badgeNumber: z.string(),
    rank: z.string().optional(),
    stationIds: z.array(objectId),
    dutyStatus: z.enum(['on_duty', 'off_duty', 'on_leave']),
    activeAssignments: z.number().int(),
    available: z
      .boolean()
      .meta({ description: 'On duty and without an active primary assignment' }),
    lastLocation: geoPointSchema
      .optional()
      .meta({ description: 'Only while on duty; visible to dispatchers and admins only' }),
    lastLocationAt: isoDate.optional(),
  })
  .meta({ id: 'Officer' });

export const myAssignmentSchema = z
  .object({ assignment: caseAssignmentSchema, case: policeCaseSchema })
  .meta({ id: 'MyAssignment' });
