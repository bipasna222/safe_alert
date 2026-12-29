import { z } from 'zod';
import type { HeaderDoc, RouteSpec } from '../../openapi/registry.js';
import { okBody } from '../../openapi/schemas.js';
import { idParamsSchema } from '../../utils/http.js';
import { createAlertsController } from './alerts.controller.js';
import { alertSchema, publicAlertSchema } from './alerts.dto.js';
import type { AlertsService } from './alerts.service.js';
import {
  cancelAlertBodySchema,
  issueAlertBodySchema,
  listAlertsQuerySchema,
  updateAlertBodySchema,
} from './alerts.validation.js';

const record = {
  id: '6772a1f2c4e1b2a3d4e5fa01',
  kind: 'alert',
  level: 'critical',
  status: 'active',
  zone: {
    id: '6772a1f2c4e1b2a3d4e5f6c3',
    title: 'Bagmati river flood zone',
    hazardType: 'flood',
    severity: 'high',
  },
  title: { en: 'Flood warning', ne: 'बाढी चेतावनी' },
  body: { en: 'Move to higher ground now.' },
  informDistrictCodes: ['KTM'],
  issuedBy: { id: '6772a1f2c4e1b2a3d4e5f601', name: 'Government Admin' },
  issuedAt: '2026-12-29T10:15:00.000Z',
  expiresAt: '2026-12-30T10:15:00.000Z',
  audience: { inside: 1240, outside: 5310 },
};
const detail = {
  ...record,
  delivery: {
    recipients: 6550,
    inside: 1240,
    outside: 5310,
    read: 880,
    channels: ['in_app', 'push'],
    fanout: 'done',
    push: {
      enabled: true,
      messages: 7020,
      queued: 0,
      sending: 0,
      sent: 6390,
      delivered: 2210,
      opened: 830,
      failed: 41,
      dropped: 589,
      reasons: { token_invalid: 412, alert_cancelled: 177, 'messaging/server-unavailable': 41 },
      reach: {
        devices: 6810,
        withoutDevice: 210,
        notificationsDenied: 380,
        criticalAlertsGranted: 1904,
      },
    },
  },
  history: [
    {
      ...record,
      id: '6772a1f2c4e1b2a3d4e5fa02',
      kind: 'update',
      relatedAlert: record.id,
      body: { en: 'The bridge is closed; use the north road.' },
    },
  ],
};
const T = ['Alerts'];
const idempotencyHeader: HeaderDoc = {
  name: 'Idempotency-Key',
  description:
    'A random id the dashboard generates once per "Send" and re-sends if it retries after a network failure. A retry returns the alert already issued (`200` + `Idempotent-Replayed: true`) instead of alerting people twice.',
  example: '5b0f3c1e-8f0a-4b8e-9d55-2a1c6e7f0b14',
};
const publicExample = {
  id: record.id,
  level: 'critical',
  status: 'active',
  zone: record.zone,
  areaName: { en: 'Bagmati riverside, wards 4–6, Kathmandu' },
  title: { en: 'Flood warning', ne: 'बाढी चेतावनी' },
  body: { en: 'The bridge is closed; use the north road.' },
  instructions: { en: '1. Move to the 2nd floor or higher. 2. Do not cross flowing water.' },
  issuedAt: record.issuedAt,
  updatedAt: '2026-12-29T11:05:00.000Z',
  expiresAt: record.expiresAt,
  updates: [
    {
      id: '6772a1f2c4e1b2a3d4e5fa02',
      level: 'critical',
      title: { en: 'Flood warning', ne: 'बाढी चेतावनी' },
      body: { en: 'The bridge is closed; use the north road.' },
      issuedAt: '2026-12-29T11:05:00.000Z',
    },
  ],
};
const notFound = { description: '`ALERT_NOT_FOUND`' };

/**
 * Emergency alerts. They target an APPROVED hazard zone only; a report's coordinates can never
 * select an audience. Issuing is restricted to Government Admins; a critical alert needs an
 * explicit `confirm: true`.
 */
export function alertsRoutes(alerts: AlertsService): RouteSpec[] {
  const c = createAlertsController(alerts);
  const read = { type: 'permission', permission: 'alert:read' } as const;
  const issue = { type: 'permission', permission: 'alert:issue' } as const;
  return [
    {
      method: 'get',
      path: '/alerts/active',
      operationId: 'listActiveAlerts',
      summary: 'Alerts in force now (public)',
      description:
        'The in-app fallback for push: the app calls this when it opens or resumes and compares each alert’s zone (`GET /zones/active/:id`) with the device’s position on the device itself, so the server never learns where the person is. Current wording only; no officials’ names, reasons or audience figures. Critical first.',
      tags: T,
      access: { type: 'public' },
      responses: {
        200: {
          description: 'Active alerts',
          schema: z.array(publicAlertSchema),
          example: okBody([publicExample]),
        },
      },
      handler: c.publicActive,
    },
    {
      method: 'get',
      path: '/alerts/:id',
      operationId: 'getPublicAlert',
      summary: 'One alert as the public sees it (public)',
      description:
        'Accepts the id of the original alert or of any update/cancellation (push `data.alertId` or `data.recordId`). Also returns cancelled and expired alerts, so a phone can show “all clear” or “expired” for a notification it already received.',
      tags: T,
      access: { type: 'public' },
      request: { params: idParamsSchema },
      responses: {
        200: {
          description: 'The alert',
          schema: publicAlertSchema,
          example: okBody(publicExample),
        },
        404: notFound,
      },
      handler: c.publicGet,
    },
    {
      method: 'get',
      path: '/gov/alerts',
      operationId: 'listAlerts',
      summary: 'Alert history',
      description:
        'Original alerts, newest first, with audience counts and how many updates followed. Counts only — never who was notified.',
      tags: T,
      access: read,
      request: { query: listAlertsQuerySchema },
      responses: {
        200: {
          description: 'A page of alerts',
          schema: alertSchema,
          paged: true,
          example: okBody([{ ...record, updates: 1 }], {
            limit: 20,
            count: 1,
            hasMore: false,
            nextCursor: null,
            sortBy: 'issuedAt',
            order: 'desc',
          }),
        },
      },
      handler: c.list,
    },
    {
      method: 'get',
      path: '/gov/alerts/:id',
      operationId: 'getAlert',
      summary: 'One alert with its updates, cancellation and delivery statistics',
      tags: T,
      access: read,
      request: { params: idParamsSchema },
      responses: {
        200: { description: 'The alert', schema: alertSchema, example: okBody(detail) },
        404: notFound,
      },
      handler: c.get,
    },
    {
      method: 'post',
      path: '/gov/alerts',
      operationId: 'issueAlert',
      summary: 'Issue an emergency alert for an approved hazard zone',
      description:
        'Government Admin only. The zone must be **approved and currently valid**; drafts, pending, lifted and expired zones are refused. Audience: citizens whose fresh position (≤ 60 min) is **inside** the zone polygon (`inside_zone`; critical alerts reach them at critical priority) and, if you list `informDistrictCodes`, citizens living there who are outside it (`outside_zone`, ordinary priority, informational wording that names `areaName`). A **critical** alert requires `confirm: true`. Each recipient gets an in-app inbox entry; each of their registered devices gets an FCM push (queued, retried on transient errors). Send an `Idempotency-Key` so a retried request cannot alert people twice. Audited.',
      tags: T,
      access: issue,
      request: {
        headers: [idempotencyHeader],
        body: issueAlertBodySchema,
        bodyExamples: {
          critical: {
            summary: 'Critical flood alert',
            value: {
              zoneId: '6772a1f2c4e1b2a3d4e5f6c3',
              level: 'critical',
              title: { en: 'Flood warning', ne: 'बाढी चेतावनी' },
              body: { en: 'Move to higher ground now.' },
              informDistrictCodes: ['KTM'],
              confirm: true,
            },
          },
          advisory: {
            summary: 'Advisory, no extra audience',
            value: {
              zoneId: '6772a1f2c4e1b2a3d4e5f6c3',
              level: 'advisory',
              title: { en: 'Heavy rain expected' },
              body: { en: 'Prepare to move livestock and valuables upstairs.' },
            },
          },
        },
      },
      responses: {
        200: {
          description:
            'Idempotent replay: this `Idempotency-Key` already issued an alert, which is returned',
          schema: alertSchema,
          example: okBody(detail),
        },
        201: { description: 'Issued', schema: alertSchema, example: okBody(detail) },
        400: { description: '`VALIDATION_FAILED` (incl. `CONFIRMATION_REQUIRED` for critical)' },
        409: { description: '`ZONE_NOT_APPROVED`, `ZONE_NOT_ACTIVE`, `DUPLICATE_ALERT`' },
      },
      handler: c.issue,
    },
    {
      method: 'post',
      path: '/gov/alerts/:id/update',
      operationId: 'updateAlert',
      summary: 'Update an active alert',
      description:
        'Alerts are immutable, so this issues a NEW linked update that reaches everyone already told plus anyone now inside the zone. Allowed only while the alert is active and its zone is still approved.',
      tags: T,
      access: issue,
      request: {
        params: idParamsSchema,
        body: updateAlertBodySchema,
        bodyExamples: {
          newInfo: {
            summary: 'New instruction',
            value: { body: { en: 'The bridge is closed; use the north road.' } },
          },
        },
      },
      responses: {
        200: {
          description: 'The alert with the new update in its history',
          schema: alertSchema,
          example: okBody(detail),
        },
        404: notFound,
        409: { description: '`ALERT_CANCELLED`, `ALERT_EXPIRED`, `ZONE_NOT_ACTIVE`' },
      },
      handler: c.update,
    },
    {
      method: 'post',
      path: '/gov/alerts/:id/cancel',
      operationId: 'cancelAlert',
      summary: 'Cancel an alert: all-clear or correction',
      description:
        'Marks the alert cancelled and tells everyone it reached. `all_clear` = the danger has passed; `correction` = the alert was wrong. A zone with active alerts cannot be lifted until they are cancelled.',
      tags: T,
      access: issue,
      request: {
        params: idParamsSchema,
        body: cancelAlertBodySchema,
        bodyExamples: {
          clear: {
            summary: 'All clear',
            value: {
              type: 'all_clear',
              reason: 'Water levels have receded below the danger mark.',
            },
          },
        },
      },
      responses: {
        200: {
          description: 'The cancelled alert',
          schema: alertSchema,
          example: okBody({
            ...detail,
            status: 'cancelled',
            cancellation: {
              type: 'all_clear',
              reason: 'Water levels have receded below the danger mark.',
              by: { id: '6772a1f2c4e1b2a3d4e5f601', name: 'Government Admin' },
              at: '2026-12-29T14:00:00.000Z',
            },
          }),
        },
        404: notFound,
        409: { description: '`ALERT_CANCELLED`, `ALERT_EXPIRED`' },
      },
      handler: c.cancel,
    },
  ];
}
