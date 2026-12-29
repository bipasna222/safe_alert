import type { RouteSpec } from '../../openapi/registry.js';
import { okBody } from '../../openapi/schemas.js';
import { idParamsSchema } from '../../utils/http.js';
import { createGovReportsController } from './govReports.controller.js';
import { govReportSchema, revealedContactSchema } from './govReports.dto.js';
import type { GovReportsService } from './govReports.service.js';
import {
  duplicateBodySchema,
  listGovReportsQuerySchema,
  rejectBodySchema,
  requestInfoBodySchema,
  revealBodySchema,
  startReviewBodySchema,
  resolveReportBodySchema,
  verifyBodySchema,
} from './govReports.validation.js';

const example = {
  id: '6772a1f2c4e1b2a3d4e5f7b2',
  category: 'landslide',
  description: 'Landslide blocked the road near the school; two houses damaged.',
  selfSeverity: 'high',
  incidentLocation: { type: 'Point', coordinates: [85.324, 27.7172] },
  accuracyMeters: 12,
  locationSource: 'gps',
  media: [],
  status: 'under_review',
  reporterPseudonym: 'Citizen-9F3A1C0B27',
  createdAt: '2026-12-29T10:15:00.000Z',
  updatedAt: '2026-12-29T10:20:00.000Z',
};
const notFound = { description: '`REPORT_NOT_FOUND`' };
const badTransition = {
  description:
    '`INVALID_TRANSITION` (e.g. verifying a report nobody is reviewing) or `CONFLICT_STATE` (somebody else changed it first)',
};

export function govReportsRoutes(gov: GovReportsService): RouteSpec[] {
  const c = createGovReportsController(gov);
  const review = { type: 'permission', permission: 'disaster_report:review' } as const;
  const verify = { type: 'permission', permission: 'disaster_report:verify' } as const;
  const action = (partial: Omit<RouteSpec, 'method' | 'tags' | 'access'>): RouteSpec => ({
    method: 'post',
    tags: ['Government verification'],
    access: verify,
    ...partial,
  });

  return [
    {
      method: 'get',
      path: '/gov/reports',
      operationId: 'listDisasterReportsForReview',
      summary: 'Verification queue',
      description:
        'Disaster reports, oldest first by default. Reporters appear only as a pseudonym; the citizen’s user id and contact details are never included.',
      tags: ['Government verification'],
      access: review,
      request: { query: listGovReportsQuerySchema },
      responses: {
        200: {
          description: 'A page of reports',
          schema: govReportSchema,
          paged: true,
          example: okBody([example], {
            limit: 20,
            count: 1,
            hasMore: false,
            nextCursor: null,
            sortBy: 'createdAt',
            order: 'asc',
          }),
        },
      },
      handler: c.list,
    },
    {
      method: 'get',
      path: '/gov/reports/:id',
      operationId: 'getDisasterReportForReview',
      summary: 'Report detail with full internal timeline',
      tags: ['Government verification'],
      access: review,
      request: { params: idParamsSchema },
      responses: {
        200: {
          description: 'The report',
          schema: govReportSchema,
          example: okBody({
            ...example,
            timeline: [
              {
                id: '6772a1f2c4e1b2a3d4e5f7a1',
                type: 'status_change',
                toStatus: 'submitted',
                note: 'Your report was received.',
                visibility: 'reporter',
                createdAt: '2026-12-29T10:15:00.000Z',
              },
            ],
          }),
        },
        404: notFound,
      },
      handler: c.get,
    },
    action({
      path: '/gov/reports/:id/start-review',
      operationId: 'startReviewingReport',
      summary: 'Start reviewing a report',
      description:
        '`submitted` → `under_review`. The reporter sees “An official has started reviewing your report.”',
      request: { params: idParamsSchema, body: startReviewBodySchema },
      responses: {
        200: { description: 'Updated report', schema: govReportSchema, example: okBody(example) },
        404: notFound,
        409: badTransition,
      },
      handler: c.startReview,
    }),
    action({
      path: '/gov/reports/:id/verify',
      operationId: 'verifyReport',
      summary: 'Verify a report',
      description:
        '`under_review` → `verified`: an official judged the report credible. This does **not** define an affected area or issue an alert. The reporter is notified; audited.',
      request: {
        params: idParamsSchema,
        body: verifyBodySchema,
        bodyExamples: {
          withNote: {
            summary: 'With an internal note',
            value: { note: 'Matches the district office’s own report from this morning.' },
          },
        },
      },
      responses: {
        200: {
          description: 'Updated report',
          schema: govReportSchema,
          example: okBody({ ...example, status: 'verified' }),
        },
        404: notFound,
        409: badTransition,
      },
      handler: c.verify,
    }),
    action({
      path: '/gov/reports/:id/resolve',
      operationId: 'resolveReport',
      summary: 'Mark the incident as resolved',
      description:
        '`verified` → `resolved`: the incident is over or has been handled. The reporter is told. Lifting a danger zone and cancelling its alerts are separate, explicit actions. Audited.',
      request: {
        params: idParamsSchema,
        body: resolveReportBodySchema,
        bodyExamples: {
          done: {
            summary: 'Resolved',
            value: { note: 'Road reopened; district office confirms.' },
          },
        },
      },
      responses: {
        200: {
          description: 'Updated report',
          schema: govReportSchema,
          example: okBody({ ...example, status: 'resolved' }),
        },
        404: notFound,
        409: badTransition,
      },
      handler: c.resolve,
    }),
    action({
      path: '/gov/reports/:id/reject',
      operationId: 'rejectReport',
      summary: 'Reject a report',
      description: 'The `reason` is shown to the reporter. Audited.',
      request: {
        params: idParamsSchema,
        body: rejectBodySchema,
        bodyExamples: {
          reason: { summary: 'Reject', value: { reason: 'The photo shows a different location.' } },
        },
      },
      responses: {
        200: {
          description: 'Updated report',
          schema: govReportSchema,
          example: okBody({
            ...example,
            status: 'rejected',
            rejectionReason: 'The photo shows a different location.',
          }),
        },
        404: notFound,
        409: badTransition,
      },
      handler: c.reject,
    }),
    action({
      path: '/gov/reports/:id/request-info',
      operationId: 'requestMoreInformation',
      summary: 'Ask the reporter for more information',
      description:
        '`under_review` → `needs_info`. The reporter answers with `POST /reports/disaster/{id}/respond`.',
      request: {
        params: idParamsSchema,
        body: requestInfoBodySchema,
        bodyExamples: {
          ask: {
            summary: 'Ask',
            value: { message: 'Please confirm the name of the nearest school.' },
          },
        },
      },
      responses: {
        200: {
          description: 'Updated report',
          schema: govReportSchema,
          example: okBody({ ...example, status: 'needs_info' }),
        },
        404: notFound,
        409: badTransition,
      },
      handler: c.requestInfo,
    }),
    action({
      path: '/gov/reports/:id/duplicate',
      operationId: 'markReportDuplicate',
      summary: 'Mark a report as a duplicate of another',
      description:
        'Never automatic: a person decides. Nothing about the incident area is derived from either report.',
      request: {
        params: idParamsSchema,
        body: duplicateBodySchema,
        bodyExamples: {
          dup: { summary: 'Duplicate', value: { duplicateOf: '6772a1f2c4e1b2a3d4e5f7b9' } },
        },
      },
      responses: {
        200: {
          description: 'Updated report',
          schema: govReportSchema,
          example: okBody({
            ...example,
            status: 'duplicate',
            duplicateOf: '6772a1f2c4e1b2a3d4e5f7b9',
          }),
        },
        404: notFound,
        409: badTransition,
      },
      handler: c.markDuplicate,
    }),
    {
      method: 'post',
      path: '/gov/reports/:id/reveal-reporter',
      operationId: 'revealReporterContact',
      summary: 'Reveal the reporter’s contact details',
      description:
        'The only way for government staff to see who reported. Government Admin only, a written justification is mandatory, the action is audited and the reporter is notified. The response is never cached.',
      tags: ['Government verification'],
      access: { type: 'permission', permission: 'reporter:reveal_government' },
      request: {
        params: idParamsSchema,
        body: revealBodySchema,
        bodyExamples: {
          reveal: {
            summary: 'Reveal',
            value: { reason: 'Need to call the reporter to confirm the exact bridge location.' },
          },
        },
      },
      responses: {
        200: {
          description: 'Contact details',
          schema: revealedContactSchema,
          example: okBody({ displayName: 'Sita Gurung', phone: '+9779841234567', language: 'ne' }),
        },
        404: notFound,
      },
      handler: c.revealReporter,
    },
  ];
}
