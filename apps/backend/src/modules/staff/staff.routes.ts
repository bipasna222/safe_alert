import { z } from 'zod';
import type { RouteSpec } from '../../openapi/registry.js';
import { okBody } from '../../openapi/schemas.js';
import { idParamsSchema } from '../../utils/http.js';
import { createStaffController } from './staff.controller.js';
import { provisionedStaffSchema, staffSchema } from './staff.dto.js';
import type { StaffService } from './staff.service.js';
import {
  createStaffBodySchema,
  emptyBodySchema,
  listStaffQuerySchema,
  staffStatusBodySchema,
} from './staff.validation.js';

const exampleStaff = {
  id: '6772a1f2c4e1b2a3d4e5f6e5',
  role: 'dispatcher',
  displayName: 'Ram Thapa',
  email: 'ram.thapa@police.example.np',
  status: 'active',
  mustChangePassword: true,
  createdAt: '2026-12-29T10:15:00.000Z',
  police: {
    stationIds: ['6772a1f2c4e1b2a3d4e5f6d4'],
    badgeNumber: 'NP-10234',
    rank: 'Inspector',
    dutyStatus: 'off_duty',
  },
};

export function staffRoutes(staff: StaffService): RouteSpec[] {
  const c = createStaffController(staff);
  return [
    {
      method: 'post',
      path: '/staff',
      operationId: 'createStaff',
      summary: 'Provision a staff account',
      description:
        'The ONLY way (besides the operator CLI that creates the first root admin) to obtain a government or police account. The server checks that the caller’s role may grant the requested role — Government Admin: government admins, verifiers, police admins; Police Admin: dispatchers and officers at their own stations; nobody else — and generates a one-time temporary password, returned once. The new user must change it at first sign-in. Audited.',
      tags: ['Staff'],
      access: { type: 'permission', permission: 'staff:manage' },
      request: {
        body: createStaffBodySchema,
        bodyExamples: {
          dispatcher: {
            summary: 'Police Admin creates a dispatcher',
            value: {
              role: 'dispatcher',
              email: 'ram.thapa@police.example.np',
              displayName: 'Ram Thapa',
              police: {
                stationIds: ['6772a1f2c4e1b2a3d4e5f6d4'],
                badgeNumber: 'NP-10234',
                rank: 'Inspector',
              },
            },
          },
          verifier: {
            summary: 'Government Admin creates a verifier',
            value: {
              role: 'government_verifier',
              email: 'maya.rai@gov.example.np',
              displayName: 'Maya Rai',
              authority: {
                authorityName: 'District Administration Office, Kaski',
                level: 'district',
                designation: 'Disaster Officer',
                districtCodes: ['KAS'],
              },
            },
          },
        },
      },
      responses: {
        201: {
          description: 'Created. `temporaryPassword` is shown only this once.',
          schema: provisionedStaffSchema,
          example: okBody({ staff: exampleStaff, temporaryPassword: 'Xk7mQ2pRvN9sTwBd' }),
        },
        403: { description: '`ROLE_NOT_PROVISIONABLE` or `STATION_OUT_OF_SCOPE`' },
        409: { description: '`DUPLICATE_RESOURCE` (e-mail or badge number already used)' },
      },
      handler: c.create,
    },
    {
      method: 'get',
      path: '/staff',
      operationId: 'listStaff',
      summary: 'List staff accounts you manage',
      description:
        'Government Admin sees government staff and police admins; Police Admin sees dispatchers and officers sharing their stations.',
      tags: ['Staff'],
      access: { type: 'permission', permission: 'staff:manage' },
      request: { query: listStaffQuerySchema },
      responses: {
        200: {
          description: 'A page of staff',
          schema: staffSchema,
          paged: true,
          example: okBody([exampleStaff], {
            limit: 20,
            count: 1,
            hasMore: false,
            nextCursor: null,
            sortBy: 'createdAt',
            order: 'desc',
          }),
        },
      },
      handler: c.list,
    },
    {
      method: 'patch',
      path: '/staff/:id/status',
      operationId: 'setStaffStatus',
      summary: 'Disable or re-enable a staff account',
      description:
        'Disabling signs the person out of every device immediately. You cannot change your own status. Out-of-scope accounts answer `404`. Audited.',
      tags: ['Staff'],
      access: { type: 'permission', permission: 'staff:manage' },
      request: {
        params: idParamsSchema,
        body: staffStatusBodySchema,
        bodyExamples: {
          disable: {
            summary: 'Disable',
            value: { status: 'disabled', reason: 'Left the department' },
          },
        },
      },
      responses: {
        200: {
          description: 'Updated account',
          schema: staffSchema,
          example: okBody({ ...exampleStaff, status: 'disabled' }),
        },
        404: { description: '`STAFF_NOT_FOUND`' },
        409: { description: '`NO_CHANGE`' },
      },
      handler: c.setStatus,
    },
    {
      method: 'post',
      path: '/staff/:id/reset-password',
      operationId: 'resetStaffPassword',
      summary: 'Reset a staff password',
      description:
        'Generates a new one-time temporary password (returned once), signs the person out everywhere and forces a change at next sign-in. Audited.',
      tags: ['Staff'],
      access: { type: 'permission', permission: 'staff:manage' },
      request: { params: idParamsSchema, body: emptyBodySchema },
      responses: {
        200: {
          description: 'New temporary password',
          schema: z.object({ temporaryPassword: z.string() }),
          example: okBody({ temporaryPassword: 'Xk7mQ2pRvN9sTwBd' }),
        },
        404: { description: '`STAFF_NOT_FOUND`' },
      },
      handler: c.resetPassword,
    },
  ];
}
