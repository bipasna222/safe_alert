import type { RouteSpec } from '../../openapi/registry.js';
import { okBody } from '../../openapi/schemas.js';
import { messageSchema } from '../auth/auth.dto.js';
import { idParamsSchema } from '../../utils/http.js';
import { createZonesAdminController } from './zonesAdmin.controller.js';
import { zoneAdminSchema } from './zonesAdmin.dto.js';
import type { ZonesAdminService } from './zonesAdmin.service.js';
import {
  approveZoneBodySchema,
  createZoneBodySchema,
  emptyZoneBodySchema,
  liftZoneBodySchema,
  listZonesQuerySchema,
  returnZoneBodySchema,
  submitZoneBodySchema,
  updateZoneBodySchema,
} from './zonesAdmin.validation.js';

const polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [85.3, 27.68],
      [85.34, 27.68],
      [85.34, 27.72],
      [85.3, 27.72],
      [85.3, 27.68],
    ],
  ],
};
const person = (name: string, role: string) => ({ id: '6772a1f2c4e1b2a3d4e5f601', name, role });
const example = {
  id: '6772a1f2c4e1b2a3d4e5f6c3',
  lineage: '6772a1f2c4e1b2a3d4e5f6c3',
  version: 1,
  title: 'Bagmati river flood zone',
  hazardType: 'flood',
  severity: 'high',
  geometry: polygon,
  areaKm2: 17.6,
  status: 'pending_approval',
  effectiveStatus: 'pending_approval',
  validFrom: '2026-12-29T06:00:00.000Z',
  validUntil: '2026-12-31T06:00:00.000Z',
  draftedBy: person('Maya Rai', 'government_verifier'),
  submittedAt: '2026-12-29T06:01:00.000Z',
  evidenceReports: ['6772a1f2c4e1b2a3d4e5f7b2'],
  createdAt: '2026-12-29T05:50:00.000Z',
  updatedAt: '2026-12-29T06:01:00.000Z',
};
const zoneResponse = (status: string, description = 'The zone') => ({
  description,
  schema: zoneAdminSchema,
  example: okBody({ ...example, status, effectiveStatus: status }),
});
const notFound = { description: '`ZONE_NOT_FOUND`' };
const T = ['Hazard zones'];

/**
 * Hazard-zone management. A zone is the ONLY thing an alert can target, and it only exists
 * because an official DREW it (never from report points) and a DIFFERENT Government Admin
 * approved it.
 */
export function zonesAdminRoutes(zones: ZonesAdminService): RouteSpec[] {
  const c = createZonesAdminController(zones);
  const read = { type: 'permission', permission: 'zone:read' } as const;
  const draft = { type: 'permission', permission: 'zone:draft' } as const;
  const approve = { type: 'permission', permission: 'zone:approve' } as const;
  const pageMeta = {
    limit: 20,
    count: 1,
    hasMore: false,
    nextCursor: null,
    sortBy: 'updatedAt',
    order: 'desc',
  };

  return [
    {
      method: 'get',
      path: '/gov/zones',
      operationId: 'listZones',
      summary: 'List hazard zones (all statuses)',
      description:
        'Drafts, zones awaiting approval, approved, lifted and superseded. `status=active` means approved and currently valid. Polygons are omitted unless `includeGeometry=true`.',
      tags: T,
      access: read,
      request: { query: listZonesQuerySchema },
      responses: {
        200: {
          description: 'A page of zones',
          schema: zoneAdminSchema,
          paged: true,
          example: okBody([{ ...example, geometry: undefined }], pageMeta),
        },
      },
      handler: c.list,
    },
    {
      method: 'get',
      path: '/gov/zones/:id',
      operationId: 'getZone',
      summary: 'One zone, with its polygon',
      tags: T,
      access: read,
      request: { params: idParamsSchema },
      responses: { 200: zoneResponse('pending_approval'), 404: notFound },
      handler: c.get,
    },
    {
      method: 'post',
      path: '/gov/zones',
      operationId: 'createZoneDraft',
      summary: 'Draw a new hazard zone (draft)',
      description:
        'Creates a DRAFT. The polygon is validated (closed rings, no self-intersection, inside Nepal, ≤ 2000 vertices) and its area computed on the server. A draft is invisible to the public and cannot be used by alerts. Audited.',
      tags: T,
      access: draft,
      request: {
        body: createZoneBodySchema,
        bodyExamples: {
          flood: {
            summary: 'Flood zone',
            value: {
              title: 'Bagmati river flood zone',
              hazardType: 'flood',
              severity: 'high',
              geometry: polygon,
              evidenceReportIds: ['6772a1f2c4e1b2a3d4e5f7b2'],
            },
          },
        },
      },
      responses: {
        201: zoneResponse('draft', 'Draft created'),
        400: { description: '`VALIDATION_FAILED` — `details` explains each geometry problem' },
        422: { description: '`ENTITY_INVALID` (e.g. area outside the allowed range)' },
      },
      handler: c.create,
    },
    {
      method: 'patch',
      path: '/gov/zones/:id',
      operationId: 'updateZoneDraft',
      summary: 'Edit a draft (including its polygon)',
      description:
        'Only drafts, and only by their drafter or a Government Admin. An approved zone is never edited — use `amend`.',
      tags: T,
      access: draft,
      request: {
        params: idParamsSchema,
        body: updateZoneBodySchema,
        bodyExamples: {
          retitle: { summary: 'Rename', value: { title: 'Bagmati river flood zone (east bank)' } },
        },
      },
      responses: {
        200: zoneResponse('draft'),
        403: { description: '`NOT_DRAFTER`' },
        404: notFound,
        409: { description: '`ZONE_NOT_DRAFT`' },
      },
      handler: c.update,
    },
    {
      method: 'delete',
      path: '/gov/zones/:id',
      operationId: 'discardZoneDraft',
      summary: 'Discard a draft',
      tags: T,
      access: draft,
      request: { params: idParamsSchema },
      responses: {
        200: {
          description: 'Discarded',
          schema: messageSchema,
          example: okBody({ message: 'Draft discarded' }),
        },
        404: notFound,
        409: { description: '`ZONE_NOT_DRAFT`' },
      },
      handler: c.discard,
    },
    {
      method: 'post',
      path: '/gov/zones/:id/submit',
      operationId: 'submitZone',
      summary: 'Submit a draft for approval',
      description:
        'Sets the validity window (mandatory: every danger zone expires). Moves the draft to `pending_approval`; it can now be approved — by someone else. Audited.',
      tags: T,
      access: draft,
      request: {
        params: idParamsSchema,
        body: submitZoneBodySchema,
        bodyExamples: {
          window: { summary: '48 hours', value: { validUntil: '2026-12-31T06:00:00.000Z' } },
        },
      },
      responses: {
        200: zoneResponse('pending_approval'),
        404: notFound,
        409: { description: '`ZONE_NOT_DRAFT`' },
      },
      handler: c.submit,
    },
    {
      method: 'post',
      path: '/gov/zones/:id/return',
      operationId: 'returnZone',
      summary: 'Send a submitted zone back to draft with a comment',
      tags: T,
      access: approve,
      request: {
        params: idParamsSchema,
        body: returnZoneBodySchema,
        bodyExamples: {
          why: {
            summary: 'Return',
            value: { comment: 'The boundary cuts through the river; extend 500 m east.' },
          },
        },
      },
      responses: {
        200: zoneResponse('draft'),
        404: notFound,
        409: { description: '`ZONE_NOT_PENDING`' },
      },
      handler: c.returnToDraft,
    },
    {
      method: 'post',
      path: '/gov/zones/:id/approve',
      operationId: 'approveZone',
      summary: 'Approve and publish a zone',
      description:
        '**Four-eyes:** the person who drafted the zone cannot approve it (`403 SEPARATION_OF_DUTIES`). Approval publishes the zone to the public map and makes it targetable by alerts. Approving a new version supersedes the previous one. Audited.',
      tags: T,
      access: approve,
      request: {
        params: idParamsSchema,
        body: approveZoneBodySchema,
        bodyExamples: {
          ok: { summary: 'Approve', value: { note: 'Boundary checked against the district map.' } },
        },
      },
      responses: {
        200: zoneResponse('approved', 'Approved and published'),
        403: { description: '`SEPARATION_OF_DUTIES`' },
        404: notFound,
        409: { description: '`ZONE_NOT_PENDING`' },
      },
      handler: c.approve,
    },
    {
      method: 'post',
      path: '/gov/zones/:id/amend',
      operationId: 'amendZone',
      summary: 'Start a new version of an approved zone',
      description:
        'Copies the approved zone into a new DRAFT version. The approved version stays live until the new one is approved, so there is never a gap with no authoritative geometry.',
      tags: T,
      access: draft,
      request: { params: idParamsSchema, body: emptyZoneBodySchema },
      responses: {
        201: zoneResponse('draft', 'New draft version'),
        404: notFound,
        409: { description: '`ZONE_NOT_APPROVED` or `AMENDMENT_IN_PROGRESS`' },
      },
      handler: c.amend,
    },
    {
      method: 'post',
      path: '/gov/zones/:id/lift',
      operationId: 'liftZone',
      summary: 'Lift (end) a danger zone',
      description:
        'Refused while the zone has active alerts (`ZONE_HAS_ACTIVE_ALERTS`): send an all-clear first. Audited.',
      tags: T,
      access: approve,
      request: {
        params: idParamsSchema,
        body: liftZoneBodySchema,
        bodyExamples: {
          receded: { summary: 'Lift', value: { reason: 'Water levels have receded.' } },
        },
      },
      responses: {
        200: zoneResponse('lifted'),
        404: notFound,
        409: { description: '`ZONE_NOT_APPROVED` or `ZONE_HAS_ACTIVE_ALERTS`' },
      },
      handler: c.lift,
    },
  ];
}
