import type { RealtimeHub } from '../realtime/realtime.hub.js';
import type { RouteSpec } from '../../openapi/registry.js';
import { okBody } from '../../openapi/schemas.js';
import { revealedContactSchema } from '../government/govReports.dto.js';
import { idParamsSchema } from '../../utils/http.js';
import { createCasesController } from './cases.controller.js';
import { myAssignmentSchema, officerSchema, policeCaseSchema } from './cases.dto.js';
import type { CasesService } from './cases.service.js';
import {
  assignBodySchema,
  caseNoteBodySchema,
  closeBodySchema,
  declineBodySchema,
  dutyBodySchema,
  emptyCaseBodySchema,
  fieldStatusBodySchema,
  listCasesQuerySchema,
  listMyAssignmentsQuerySchema,
  listOfficersQuerySchema,
  reassignBodySchema,
  rejectCaseBodySchema,
  resolveBodySchema,
  revealCaseBodySchema,
  triageBodySchema,
} from './cases.validation.js';

const exampleCase = {
  id: '6772a1f2c4e1b2a3d4e5f7c3',
  caseNumber: 'PC-2026-000123',
  stationId: '6772a1f2c4e1b2a3d4e5f6d4',
  source: 'citizen_report',
  category: 'theft',
  priority: 'medium',
  status: 'triaged',
  isSos: false,
  reporterPseudonym: 'Citizen-9F3A1C0B27',
  description: 'My motorbike was stolen outside the Bagbazar market.',
  incidentLocation: { type: 'Point', coordinates: [85.324, 27.7172] },
  accuracyMeters: 12,
  locationSource: 'gps',
  media: [],
  createdAt: '2026-12-29T10:15:00.000Z',
  updatedAt: '2026-12-29T10:20:00.000Z',
};
const exampleAssignment = {
  id: '6772a1f2c4e1b2a3d4e5f8d1',
  officerId: '6772a1f2c4e1b2a3d4e5f9e2',
  officerName: 'Hari Karki',
  badgeNumber: 'NP-20871',
  role: 'primary',
  status: 'assigned',
  assignedAt: '2026-12-29T10:22:00.000Z',
};
const detailExample = {
  ...exampleCase,
  status: 'assigned',
  assignments: [exampleAssignment],
  timeline: [
    {
      id: '6772a1f2c4e1b2a3d4e5f7a1',
      type: 'status_change',
      toStatus: 'new',
      note: 'Your report was received and is waiting for a dispatcher.',
      visibility: 'reporter',
      createdAt: '2026-12-29T10:15:00.000Z',
    },
    {
      id: '6772a1f2c4e1b2a3d4e5f7a2',
      type: 'assignment',
      author: { role: 'dispatcher', id: '6772a1f2c4e1b2a3d4e5f9a1' },
      note: 'Assigned an officer as primary',
      visibility: 'internal',
      createdAt: '2026-12-29T10:22:00.000Z',
    },
  ],
};
const pageMeta = (sortBy: string, order = 'asc') => ({
  limit: 20,
  count: 1,
  hasMore: false,
  nextCursor: null,
  sortBy,
  order,
});
const caseResponse = (
  example: unknown = detailExample,
  description = 'The updated case (with assignments and timeline)',
) => ({ description, schema: policeCaseSchema, example: okBody(example) });
const notFound = {
  description: '`CASE_NOT_FOUND` — also returned for cases outside your stations/assignments',
};
const conflict = {
  description:
    '`INVALID_TRANSITION`, `CONFLICT_STATE` (someone changed the case first), or a specific code such as `ALREADY_ASSIGNED`',
};

export function casesRoutes(cases: CasesService, realtime?: RealtimeHub): RouteSpec[] {
  const c = createCasesController(cases, realtime);
  const T = ['Police cases'];
  const perm = (
    permission:
      | 'police_case:read'
      | 'police_case:triage'
      | 'police_case:assign'
      | 'police_case:close'
      | 'police_case:field_update'
      | 'police_case:note'
      | 'reporter:reveal_police',
  ) => ({ type: 'permission', permission }) as const;

  return [
    {
      method: 'get',
      path: '/police/cases',
      operationId: 'listCases',
      summary: 'Dispatch queue',
      description:
        'Dispatchers and Police Admins see the cases of their stations, most urgent first (critical → low), oldest first within a priority. Officers see only the cases assigned to them. The citizen’s identity is never included — only `reporterPseudonym`.',
      tags: T,
      access: perm('police_case:read'),
      request: { query: listCasesQuerySchema },
      responses: {
        200: {
          description: 'A page of cases',
          schema: policeCaseSchema,
          paged: true,
          example: okBody([exampleCase], pageMeta('priorityRank')),
        },
      },
      handler: c.list,
    },
    {
      method: 'get',
      path: '/police/me/assignments',
      operationId: 'listMyAssignments',
      summary: 'My active assignments (officer)',
      tags: T,
      access: perm('police_case:field_update'),
      request: { query: listMyAssignmentsQuerySchema },
      responses: {
        200: {
          description: 'Active assignments with their cases',
          schema: myAssignmentSchema,
          paged: true,
          example: okBody(
            [{ assignment: exampleAssignment, case: { ...exampleCase, status: 'assigned' } }],
            pageMeta('assignedAt', 'desc'),
          ),
        },
      },
      handler: c.myAssignments,
    },
    {
      method: 'get',
      path: '/police/cases/:id',
      operationId: 'getCase',
      summary: 'Case detail with assignments and full internal timeline',
      tags: T,
      access: perm('police_case:read'),
      request: { params: idParamsSchema },
      responses: { 200: caseResponse(), 404: notFound },
      handler: c.get,
    },
    {
      method: 'post',
      path: '/police/cases/:id/start-verification',
      operationId: 'startCaseVerification',
      summary: 'Start verifying a new case',
      description:
        '`new` → `under_verification`: a dispatcher has picked the report up to check it. The citizen still sees "received". Audited.',
      tags: T,
      access: perm('police_case:triage'),
      request: { params: idParamsSchema, body: emptyCaseBodySchema },
      responses: {
        200: caseResponse({ ...detailExample, status: 'under_verification', assignments: [] }),
        404: notFound,
        409: conflict,
      },
      handler: c.startVerification,
    },
    {
      method: 'post',
      path: '/police/cases/:id/triage',
      operationId: 'triageCase',
      summary: 'Verify / triage: set priority and/or category',
      description:
        'On a `new` or `under_verification` case this VERIFIES it (→ `triaged`, shown to staff as "Verified"). Changing the priority of an open case is also done here. Audited.',
      tags: T,
      access: perm('police_case:triage'),
      request: {
        params: idParamsSchema,
        body: triageBodySchema,
        bodyExamples: {
          raise: {
            summary: 'Raise to high',
            value: { priority: 'high', note: 'Caller reports the thief is still nearby.' },
          },
        },
      },
      responses: { 200: caseResponse(), 404: notFound, 409: conflict },
      handler: c.triage,
    },
    {
      method: 'post',
      path: '/police/cases/:id/assign',
      operationId: 'assignCase',
      summary: 'Assign an officer',
      description:
        'A non-SOS case must be verified first (`409 VERIFY_FIRST`). The officer must be an active police officer at the case’s station and **on duty**. At most one active primary officer per case is guaranteed by the database, so two dispatchers acting at once cannot both succeed: the loser gets `409 ALREADY_ASSIGNED`. The officer is notified and the citizen sees “A responder has been assigned.” Audited.',
      tags: T,
      access: perm('police_case:assign'),
      request: {
        params: idParamsSchema,
        body: assignBodySchema,
        bodyExamples: {
          primary: { summary: 'Primary officer', value: { officerId: '6772a1f2c4e1b2a3d4e5f9e2' } },
          support: {
            summary: 'Add support',
            value: { officerId: '6772a1f2c4e1b2a3d4e5f9e3', role: 'support' },
          },
        },
      },
      responses: {
        200: caseResponse(),
        404: notFound,
        409: {
          description:
            '`ALREADY_ASSIGNED`, `OFFICER_NOT_AVAILABLE`, `NO_PRIMARY_OFFICER`, `CASE_FINAL`',
        },
        400: { description: '`OFFICER_NOT_FOUND` / `OFFICER_NOT_AT_STATION` in `details[].code`' },
      },
      handler: c.assign,
    },
    {
      method: 'post',
      path: '/police/cases/:id/reassign',
      operationId: 'reassignCase',
      summary: 'Replace the primary officer',
      description:
        'Works while the case is assigned, acknowledged, en route or on scene. The previous assignment is kept as history (`reassigned`); the new officer must acknowledge afresh. Audited.',
      tags: T,
      access: perm('police_case:assign'),
      request: {
        params: idParamsSchema,
        body: reassignBodySchema,
        bodyExamples: {
          swap: {
            summary: 'Reassign',
            value: {
              officerId: '6772a1f2c4e1b2a3d4e5f9e3',
              reason: 'Officer’s vehicle broke down.',
            },
          },
        },
      },
      responses: {
        200: caseResponse(),
        404: notFound,
        409: { description: '`REASSIGN_NOT_ALLOWED`, `SAME_OFFICER`, `OFFICER_NOT_AVAILABLE`' },
      },
      handler: c.reassign,
    },
    {
      method: 'post',
      path: '/police/cases/:id/reject',
      operationId: 'rejectCase',
      summary: 'Reject a case that cannot be acted on',
      description:
        'Duplicate, false report, out of scope. The `reason` is shown to the citizen. Audited.',
      tags: T,
      access: perm('police_case:triage'),
      request: {
        params: idParamsSchema,
        body: rejectCaseBodySchema,
        bodyExamples: {
          dup: {
            summary: 'Duplicate',
            value: { reason: 'Duplicate of an existing case at this location.' },
          },
        },
      },
      responses: { 200: caseResponse(), 404: notFound, 409: conflict },
      handler: c.reject,
    },
    {
      method: 'post',
      path: '/police/cases/:id/acknowledge',
      operationId: 'acknowledgeAssignment',
      summary: 'Acknowledge my assignment (officer)',
      tags: T,
      access: perm('police_case:field_update'),
      request: { params: idParamsSchema, body: emptyCaseBodySchema },
      responses: {
        200: caseResponse(),
        403: { description: '`NOT_ASSIGNED`' },
        404: notFound,
        409: { description: '`ALREADY_ACKNOWLEDGED`' },
      },
      handler: c.acknowledge,
    },
    {
      method: 'post',
      path: '/police/cases/:id/decline',
      operationId: 'declineAssignment',
      summary: 'Decline an assignment I have not acknowledged (officer)',
      description:
        'Returns the case to the dispatcher (status `triaged`) and notifies them. After acknowledging, ask the dispatcher to reassign instead. Audited.',
      tags: T,
      access: perm('police_case:field_update'),
      request: {
        params: idParamsSchema,
        body: declineBodySchema,
        bodyExamples: {
          decline: {
            summary: 'Decline',
            value: { reason: 'Off duty after a double shift; handing back.' },
          },
        },
      },
      responses: { 200: caseResponse(), 404: notFound, 409: { description: '`CANNOT_DECLINE`' } },
      handler: c.decline,
    },
    {
      method: 'post',
      path: '/police/cases/:id/status',
      operationId: 'updateFieldStatus',
      summary: 'Report progress: en route / on scene (primary officer)',
      description:
        'The citizen is told “A responder is on the way / has arrived”. Requires the assignment to be acknowledged (`ACKNOWLEDGE_FIRST`).',
      tags: T,
      access: perm('police_case:field_update'),
      request: {
        params: idParamsSchema,
        body: fieldStatusBodySchema,
        bodyExamples: { enRoute: { summary: 'On my way', value: { status: 'en_route' } } },
      },
      responses: {
        200: caseResponse(),
        403: { description: '`NOT_ASSIGNED` / `NOT_PRIMARY`' },
        404: notFound,
        409: conflict,
      },
      handler: c.fieldStatus,
    },
    {
      method: 'post',
      path: '/police/cases/:id/resolve',
      operationId: 'resolveCase',
      summary: 'Resolve the case on scene (primary officer)',
      description:
        '`on_scene` → `resolved` with an outcome code. A dispatcher then reviews and closes it.',
      tags: T,
      access: perm('police_case:field_update'),
      request: {
        params: idParamsSchema,
        body: resolveBodySchema,
        bodyExamples: {
          done: {
            summary: 'Resolved',
            value: {
              outcomeCode: 'resolved_on_scene',
              note: 'Bike recovered; owner collected it.',
            },
          },
        },
      },
      responses: {
        200: caseResponse(),
        403: { description: '`NOT_ASSIGNED` / `NOT_PRIMARY`' },
        404: notFound,
        409: conflict,
      },
      handler: c.resolve,
    },
    {
      method: 'post',
      path: '/police/cases/:id/close',
      operationId: 'closeCase',
      summary: 'Close a resolved case',
      description: '`resolved` → `closed`. Releases any remaining active assignments. Audited.',
      tags: T,
      access: perm('police_case:close'),
      request: { params: idParamsSchema, body: closeBodySchema },
      responses: { 200: caseResponse(), 404: notFound, 409: conflict },
      handler: c.close,
    },
    {
      method: 'post',
      path: '/police/cases/:id/notes',
      operationId: 'addCaseNote',
      summary: 'Add a note to the case timeline',
      description:
        'Notes are internal by default. Only dispatchers and admins may set `visibility: "reporter"`, which shows the text to the citizen. Timeline entries can never be edited or deleted.',
      tags: T,
      access: perm('police_case:note'),
      request: {
        params: idParamsSchema,
        body: caseNoteBodySchema,
        bodyExamples: {
          internal: {
            summary: 'Internal note',
            value: { text: 'Witness says the vehicle left towards Teku.' },
          },
        },
      },
      responses: {
        201: caseResponse(),
        403: { description: '`VISIBILITY_NOT_ALLOWED`' },
        404: notFound,
      },
      handler: c.addNote,
    },
    {
      method: 'post',
      path: '/police/cases/:id/reveal-reporter',
      operationId: 'revealCaseReporter',
      summary: 'Reveal the reporter’s contact details',
      description:
        'For calling the citizen back. A written justification is mandatory; the action is audited and the citizen is notified. Officers can do this only while actively assigned. Never cached.',
      tags: T,
      access: perm('reporter:reveal_police'),
      request: {
        params: idParamsSchema,
        body: revealCaseBodySchema,
        bodyExamples: {
          callBack: {
            summary: 'Call back',
            value: { reason: 'Need to call the reporter for the exact entrance.' },
          },
        },
      },
      responses: {
        200: {
          description: 'Contact details',
          schema: revealedContactSchema,
          example: okBody({ displayName: 'Sita Gurung', phone: '+9779841234567', language: 'ne' }),
        },
        404: { description: '`CASE_NOT_FOUND` / `NO_REPORTER`' },
      },
      handler: c.revealReporter,
    },
    {
      method: 'get',
      path: '/police/officers',
      operationId: 'listOfficers',
      summary: 'Officer availability',
      description:
        'Officers of your stations with duty status, workload and — only while on duty — last known position. `available=true` returns on-duty officers without an active primary assignment, ready to be assigned.',
      tags: ['Officers'],
      access: { type: 'permission', permission: 'officer:read_availability' },
      request: { query: listOfficersQuerySchema },
      responses: {
        200: {
          description: 'A page of officers',
          schema: officerSchema,
          paged: true,
          example: okBody(
            [
              {
                id: '6772a1f2c4e1b2a3d4e5f9e2',
                displayName: 'Hari Karki',
                badgeNumber: 'NP-20871',
                rank: 'Sub-Inspector',
                stationIds: ['6772a1f2c4e1b2a3d4e5f6d4'],
                dutyStatus: 'on_duty',
                activeAssignments: 0,
                available: true,
                lastLocation: { type: 'Point', coordinates: [85.32, 27.7] },
                lastLocationAt: '2026-12-29T10:10:00.000Z',
              },
            ],
            pageMeta('badgeNumber'),
          ),
        },
      },
      handler: c.listOfficers,
    },
    {
      method: 'get',
      path: '/police/me/duty',
      operationId: 'getMyDuty',
      summary: 'My duty status and last shared position',
      description: 'The signed-in officer’s own record. The position is present only while on duty.',
      tags: ['Officers'],
      access: { type: 'permission', permission: 'officer:update_own_duty' },
      responses: {
        200: {
          description: 'My officer record',
          schema: officerSchema,
          example: okBody({
            id: '6772a1f2c4e1b2a3d4e5f9e2',
            displayName: 'Hari Karki',
            badgeNumber: 'NP-20871',
            stationIds: ['6772a1f2c4e1b2a3d4e5f6d4'],
            dutyStatus: 'off_duty',
            activeAssignments: 0,
            available: false,
          }),
        },
        404: { description: '`NO_POLICE_PROFILE`' },
      },
      handler: c.getDuty,
    },
    {
      method: 'put',
      path: '/police/me/duty',
      operationId: 'updateMyDuty',
      summary: 'Go on/off duty and share my position',
      description:
        'Call repeatedly while on duty to refresh your position. Going off duty erases your stored position. You cannot go off duty while you hold active assignments (`HAS_ACTIVE_ASSIGNMENTS`).',
      tags: ['Officers'],
      access: { type: 'permission', permission: 'officer:update_own_duty' },
      request: {
        body: dutyBodySchema,
        bodyExamples: {
          on: {
            summary: 'Start shift',
            value: {
              dutyStatus: 'on_duty',
              location: { longitude: 85.32, latitude: 27.7, accuracyMeters: 15 },
            },
          },
          off: { summary: 'End shift', value: { dutyStatus: 'off_duty' } },
        },
      },
      responses: {
        200: {
          description: 'My officer record',
          schema: officerSchema,
          example: okBody({
            id: '6772a1f2c4e1b2a3d4e5f9e2',
            displayName: 'Hari Karki',
            badgeNumber: 'NP-20871',
            stationIds: ['6772a1f2c4e1b2a3d4e5f6d4'],
            dutyStatus: 'on_duty',
            activeAssignments: 0,
            available: true,
          }),
        },
        409: { description: '`HAS_ACTIVE_ASSIGNMENTS`' },
      },
      handler: c.updateDuty,
    },
  ];
}
