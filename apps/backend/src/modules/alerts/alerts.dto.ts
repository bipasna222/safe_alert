import { z } from 'zod';
import { isoDate, objectId } from '../../openapi/schemas.js';
import { DISASTER_CATEGORIES } from '../reports/disasterReport.model.js';
import { AREA_SEVERITIES } from '../zones/affectedArea.model.js';
import { ALERT_KINDS, ALERT_LEVELS, CANCELLATION_TYPES, type IAlert } from './alert.model.js';
import type { Types } from 'mongoose';
import type { IAffectedArea } from '../zones/affectedArea.model.js';

const localized = z.object({ en: z.string(), ne: z.string().optional() });
const person = z.object({ id: objectId, name: z.string() });

const alertRecordSchema = z
  .object({
    id: objectId,
    kind: z.enum(ALERT_KINDS),
    level: z.enum(ALERT_LEVELS),
    status: z.enum(['active', 'cancelled', 'expired']).meta({
      description: 'Of the ORIGINAL alert; updates and cancellations mirror their original',
    }),
    zone: z.object({
      id: objectId,
      title: z.string(),
      hazardType: z.enum(DISASTER_CATEGORIES),
      severity: z.enum(AREA_SEVERITIES),
    }),
    title: localized,
    body: localized,
    instructions: localized.optional(),
    areaName: localized.optional().meta({ description: 'The affected district/region in words' }),
    informDistrictCodes: z.array(z.string()),
    issuedBy: person,
    issuedAt: isoDate,
    expiresAt: isoDate,
    relatedAlert: objectId.optional(),
    cancellation: z
      .object({ type: z.enum(CANCELLATION_TYPES), reason: z.string(), by: person, at: isoDate })
      .optional(),
    audience: z.object({ inside: z.number().int(), outside: z.number().int() }).meta({
      description:
        'How many people were notified when this record was issued — counts only, never identities',
    }),
    updates: z
      .number()
      .int()
      .optional()
      .meta({ description: 'List view: how many updates followed' }),
    delivery: z
      .object({
        recipients: z
          .number()
          .int()
          .meta({ description: 'People with an inbox entry (whole chain)' }),
        inside: z.number().int(),
        outside: z.number().int(),
        read: z.number().int(),
        channels: z.array(z.enum(['in_app', 'push'])),
        fanout: z.enum(['pending', 'done']).meta({
          description: '`pending`: working out the audience failed and is being retried',
        }),
        push: z.object({
          enabled: z.boolean(),
          messages: z
            .number()
            .int()
            .meta({ description: 'Push messages, one per device per record' }),
          queued: z.number().int(),
          sending: z.number().int(),
          sent: z.number().int().meta({
            description: 'Accepted by FCM. NOT proof that the phone showed or sounded it.',
          }),
          delivered: z.number().int().meta({
            description: 'The app confirmed receipt (lower bound: only when the app could run)',
          }),
          opened: z.number().int(),
          failed: z.number().int().meta({ description: 'Gave up after retries' }),
          dropped: z.number().int().meta({
            description: 'Deliberately not sent: dead token, or cancelled/expired/superseded first',
          }),
          reasons: z.record(z.string(), z.number().int()),
          reach: z
            .object({
              devices: z.number().int(),
              withoutDevice: z.number().int().meta({
                description: 'Recipients with no registered device: in-app only',
              }),
              notificationsDenied: z.number().int().meta({
                description: 'Devices reporting notifications turned off: nothing will show',
              }),
              criticalAlertsGranted: z.number().int().meta({
                description:
                  'Devices that POSITIVELY reported iOS Critical Alerts / Android DND override allowed. Many devices cannot report this setting at all, so this is a lower bound; any device may stay silent when muted or in Do Not Disturb.',
              }),
            })
            .meta({
              description: 'For the original alert, from the devices’ own permission reports',
            }),
        }),
      })
      .optional()
      .meta({
        description:
          'Detail view. Every recipient gets an in-app inbox entry; registered devices also get a push. No push can be guaranteed to make a sound.',
      }),
  })
  .meta({ id: 'AlertRecord' });

export const alertSchema = alertRecordSchema
  .extend({
    history: z
      .array(alertRecordSchema)
      .optional()
      .meta({ description: 'Detail view: the updates and the cancellation, oldest first' }),
  })
  .meta({ id: 'Alert' });

export type AlertDto = z.output<typeof alertSchema>;

export interface AlertContext {
  zones: Map<
    string,
    {
      title: string;
      hazardType: AlertDto['zone']['hazardType'];
      severity: AlertDto['zone']['severity'];
    }
  >;
  people: Map<string, string>;
  now: Date;
  rootStatus: Map<string, 'issued' | 'cancelled'>;
  updates?: Map<string, number>;
}

const localizedOut = (t: { en: string; ne?: string | undefined }) =>
  t.ne ? { en: t.en, ne: t.ne } : { en: t.en };

export function toAlert(alert: IAlert & { _id: Types.ObjectId }, ctx: AlertContext): AlertDto {
  const zone = ctx.zones.get(String(alert.zone));
  const rootId = String(alert.relatedAlert ?? alert._id);
  const rootStatus = ctx.rootStatus.get(rootId) ?? alert.status;
  const status =
    rootStatus === 'cancelled'
      ? 'cancelled'
      : alert.expiresAt <= ctx.now && alert.kind !== 'cancellation'
        ? 'expired'
        : 'active';
  const who = (id: Types.ObjectId) => ({
    id: String(id),
    name: ctx.people.get(String(id)) ?? 'Unknown',
  });
  return {
    id: String(alert._id),
    kind: alert.kind,
    level: alert.level,
    status,
    zone: {
      id: String(alert.zone),
      title: zone?.title ?? 'Unknown zone',
      hazardType: zone?.hazardType ?? 'other',
      severity: zone?.severity ?? 'moderate',
    },
    title: alert.title.ne ? { en: alert.title.en, ne: alert.title.ne } : { en: alert.title.en },
    body: alert.body.ne ? { en: alert.body.en, ne: alert.body.ne } : { en: alert.body.en },
    ...(alert.instructions
      ? {
          instructions: alert.instructions.ne
            ? { en: alert.instructions.en, ne: alert.instructions.ne }
            : { en: alert.instructions.en },
        }
      : {}),
    ...(alert.areaName ? { areaName: localizedOut(alert.areaName) } : {}),
    informDistrictCodes: alert.informDistrictCodes,
    issuedBy: who(alert.issuedBy),
    issuedAt: alert.issuedAt.toISOString(),
    expiresAt: alert.expiresAt.toISOString(),
    ...(alert.relatedAlert ? { relatedAlert: String(alert.relatedAlert) } : {}),
    ...(alert.cancellation
      ? {
          cancellation: {
            type: alert.cancellation.type,
            reason: alert.cancellation.reason,
            by: who(alert.cancellation.by),
            at: alert.cancellation.at.toISOString(),
          },
        }
      : {}),
    audience: { inside: alert.audience.inside, outside: alert.audience.outside },
    ...(ctx.updates ? { updates: ctx.updates.get(String(alert._id)) ?? 0 } : {}),
  };
}

// -- public (citizen) view --------------------------------------------------------------------

const publicContent = z.object({
  id: objectId,
  level: z.enum(ALERT_LEVELS),
  title: localized,
  body: localized,
  instructions: localized.optional(),
  issuedAt: isoDate,
});

export const publicAlertSchema = z
  .object({
    id: objectId.meta({ description: 'The original alert; push `data.alertId`' }),
    level: z.enum(ALERT_LEVELS).meta({ description: 'Current level (after any update)' }),
    status: z.enum(['active', 'cancelled', 'expired']),
    zone: z.object({
      id: objectId,
      title: z.string(),
      hazardType: z.enum(DISASTER_CATEGORIES),
      severity: z.enum(AREA_SEVERITIES),
    }),
    areaName: localized.meta({
      description: 'The affected district/region (zone title if none given)',
    }),
    title: localized.meta({ description: 'Current wording (latest update)' }),
    body: localized,
    instructions: localized.optional(),
    issuedAt: isoDate,
    updatedAt: isoDate.meta({ description: 'Time of the latest update (or of the original)' }),
    expiresAt: isoDate,
    updates: z.array(publicContent).meta({ description: 'Updates, oldest first' }),
    cancellation: z
      .object({
        type: z.enum(CANCELLATION_TYPES),
        at: isoDate,
        title: localized,
        body: localized,
      })
      .optional()
      .meta({ description: 'What recipients were told. The internal reason is never public.' }),
  })
  .meta({ id: 'PublicAlert' });

export type PublicAlertDto = z.output<typeof publicAlertSchema>;

export function toPublicAlert(
  root: IAlert & { _id: Types.ObjectId },
  records: (IAlert & { _id: Types.ObjectId })[],
  zone:
    | (Pick<IAffectedArea, 'title' | 'hazardType' | 'severity'> & { _id: Types.ObjectId })
    | undefined,
  now: Date,
): PublicAlertDto {
  const updates = records.filter((r) => r.kind === 'update');
  const cancellation = records.find((r) => r.kind === 'cancellation');
  const current = updates.at(-1) ?? root;
  const status =
    root.status === 'cancelled' ? 'cancelled' : root.expiresAt <= now ? 'expired' : 'active';
  return {
    id: String(root._id),
    level: current.level,
    status,
    zone: {
      id: String(root.zone),
      title: zone?.title ?? 'Unknown zone',
      hazardType: zone?.hazardType ?? 'other',
      severity: zone?.severity ?? 'moderate',
    },
    areaName: root.areaName ? localizedOut(root.areaName) : { en: zone?.title ?? 'Affected area' },
    title: localizedOut(current.title),
    body: localizedOut(current.body),
    ...(current.instructions ? { instructions: localizedOut(current.instructions) } : {}),
    issuedAt: root.issuedAt.toISOString(),
    updatedAt: current.issuedAt.toISOString(),
    expiresAt: root.expiresAt.toISOString(),
    updates: updates.map((u) => ({
      id: String(u._id),
      level: u.level,
      title: localizedOut(u.title),
      body: localizedOut(u.body),
      ...(u.instructions ? { instructions: localizedOut(u.instructions) } : {}),
      issuedAt: u.issuedAt.toISOString(),
    })),
    ...(cancellation?.cancellation
      ? {
          cancellation: {
            type: cancellation.cancellation.type,
            at: cancellation.issuedAt.toISOString(),
            title: localizedOut(cancellation.title),
            body: localizedOut(cancellation.body),
          },
        }
      : {}),
  };
}
