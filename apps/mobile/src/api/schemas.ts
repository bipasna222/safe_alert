import { z } from 'zod';

/**
 * Response shapes of the SafeAlert API (apps/backend/src/modules/**\/*.dto.ts), validated at
 * runtime. Server enums (status, category, type…) are read as plain strings on purpose: a
 * value added on the server later must show as "Update" in the app, not break a whole list.
 */

const id = z.string().min(1);
const isoDate = z.string().min(1);

export const geoPointSchema = z.object({
  type: z.literal('Point'),
  coordinates: z.tuple([z.number(), z.number()]),
});

export const mediaItemSchema = z.object({
  kind: z.string(),
  publicId: z.string(),
  secureUrl: z.string(),
  format: z.string().optional(),
  bytes: z.number().optional(),
  durationSeconds: z.number().optional(),
});

export const timelineEntrySchema = z.object({
  id,
  status: z.string().optional(),
  message: z.string(),
  createdAt: isoDate,
});

const reportBase = {
  id,
  description: z.string(),
  incidentLocation: geoPointSchema,
  accuracyMeters: z.number().optional(),
  locationSource: z.string(),
  address: z.string().optional(),
  media: z.array(mediaItemSchema),
  createdAt: isoDate,
  updatedAt: isoDate,
  timeline: z.array(timelineEntrySchema).optional(),
};

export const disasterReportSchema = z.object({
  ...reportBase,
  kind: z.literal('disaster'),
  category: z.string(),
  selfSeverity: z.string().optional(),
  status: z.string(),
  canCancel: z.boolean(),
  canRespond: z.boolean(),
});

export const policeReportSchema = z.object({
  ...reportBase,
  kind: z.literal('police'),
  caseNumber: z.string(),
  category: z.string(),
  isSos: z.boolean(),
  status: z.string(),
});

export const profileSchema = z.object({
  id,
  role: z.string(),
  displayName: z.string(),
  phone: z.string().optional(),
  email: z.string().optional(),
  phoneVerified: z.boolean(),
  pseudonym: z.string().optional(),
  language: z.string().transform((value): 'en' | 'ne' => (value === 'ne' ? 'ne' : 'en')),
  homeArea: z.object({ districtCode: z.string().optional(), municipalityCode: z.string().optional() }).optional(),
  mustChangePassword: z.boolean(),
  createdAt: isoDate,
});

export const tokenPairSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  tokenType: z.string(),
  expiresIn: z.number().positive(),
});

export const authResultSchema = z.object({ user: profileSchema, tokens: tokenPairSchema });

export const messageSchema = z.object({ message: z.string() });

export const notificationSchema = z.object({
  id,
  type: z.string(),
  priority: z.string(),
  audience: z.string(),
  title: z.string(),
  body: z.string(),
  related: z.object({ model: z.string(), id }).optional(),
  readAt: isoDate.optional(),
  createdAt: isoDate,
});

export const zoneSchema = z.object({
  id,
  title: z.string(),
  description: z.string().optional(),
  hazardType: z.string(),
  severity: z.string(),
  geometry: z.object({ type: z.string(), coordinates: z.array(z.unknown()) }),
  areaKm2: z.number().optional(),
  validFrom: isoDate,
  validUntil: isoDate,
  approvedAt: isoDate,
});

const localized = z.object({ en: z.string(), ne: z.string().optional() });

/** GET /alerts/active and /alerts/:id — the public view of an official alert. */
export const publicAlertSchema = z.object({
  id,
  level: z.enum(['critical', 'advisory', 'info']),
  status: z.enum(['active', 'cancelled', 'expired']),
  zone: z.object({ id, title: z.string(), hazardType: z.string(), severity: z.string() }),
  areaName: localized,
  title: localized,
  body: localized,
  instructions: localized.optional(),
  issuedAt: isoDate,
  updatedAt: isoDate,
  expiresAt: isoDate,
  updates: z.array(z.object({ id, level: z.string(), title: localized, body: localized, instructions: localized.optional(), issuedAt: isoDate })),
  cancellation: z.object({ type: z.enum(['all_clear', 'correction']), at: isoDate, title: localized, body: localized }).optional(),
});

export const deviceSchema = z.object({ installationId: z.string(), platform: z.string(), isActive: z.boolean().optional() });

export const pageMetaSchema = z.object({
  limit: z.number(),
  count: z.number(),
  hasMore: z.boolean(),
  nextCursor: z.string().nullable(),
  total: z.number().optional(),
});

export type GeoPoint = z.infer<typeof geoPointSchema>;
export type MediaItem = z.infer<typeof mediaItemSchema>;
export type TimelineEntry = z.infer<typeof timelineEntrySchema>;
export type DisasterReport = z.infer<typeof disasterReportSchema>;
export type PoliceReport = z.infer<typeof policeReportSchema>;
export type Report = DisasterReport | PoliceReport;
export type ReportKind = Report['kind'];
export type Profile = z.infer<typeof profileSchema>;
export type TokenPair = z.infer<typeof tokenPairSchema>;
export type AuthResult = z.infer<typeof authResultSchema>;
export type AppNotification = z.infer<typeof notificationSchema>;
export type Zone = z.infer<typeof zoneSchema>;
export type PublicAlert = z.infer<typeof publicAlertSchema>;
export type Localized = z.infer<typeof localized>;
export type PageMeta = z.infer<typeof pageMetaSchema>;
export interface Page<T> {
  items: T[];
  meta: PageMeta;
}
