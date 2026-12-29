import { z } from 'zod';
import { isoDate, objectId } from '../../openapi/schemas.js';
import { DISASTER_CATEGORIES } from '../reports/disasterReport.model.js';
import { AREA_SEVERITIES } from '../zones/affectedArea.model.js';
import { ALERT_KINDS, ALERT_LEVELS, CANCELLATION_TYPES, type IAlert } from './alert.model.js';
import type { Types } from 'mongoose';

const localized = z.object({ en: z.string(), ne: z.string().optional() });
const person = z.object({ id: objectId, name: z.string() });

const alertRecordSchema = z
  .object({
    id: objectId,
    kind: z.enum(ALERT_KINDS),
    level: z.enum(ALERT_LEVELS),
    status: z
      .enum(['active', 'cancelled', 'expired'])
      .meta({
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
    informDistrictCodes: z.array(z.string()),
    issuedBy: person,
    issuedAt: isoDate,
    expiresAt: isoDate,
    relatedAlert: objectId.optional(),
    cancellation: z
      .object({ type: z.enum(CANCELLATION_TYPES), reason: z.string(), by: person, at: isoDate })
      .optional(),
    audience: z
      .object({ inside: z.number().int(), outside: z.number().int() })
      .meta({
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
        recipients: z.number().int(),
        inside: z.number().int(),
        outside: z.number().int(),
        read: z.number().int(),
        channel: z.literal('in_app'),
        push: z.literal('not_implemented'),
      })
      .optional()
      .meta({
        description:
          'Detail view. Notifications are stored in-app; FCM push delivery is not built yet.',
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
