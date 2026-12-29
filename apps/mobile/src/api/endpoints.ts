import { z } from 'zod';
import type { ApiClient } from './client';
import {
  authResultSchema,
  deviceSchema,
  disasterReportSchema,
  messageSchema,
  notificationSchema,
  pageMetaSchema,
  policeReportSchema,
  profileSchema,
  publicAlertSchema,
  zoneSchema,
  type Page,
} from './schemas';

/**
 * Typed wrappers for every endpoint the citizen app uses (apps/backend/src/modules/*\/*.routes.ts).
 * Request bodies match the backend's strict Zod schemas exactly: an unknown key is a 400 there.
 */

export type Language = 'en' | 'ne';
export type LocationSource = 'gps' | 'manual' | 'network';
export type DisasterCategory = 'flood' | 'landslide' | 'earthquake' | 'fire' | 'storm_lightning' | 'avalanche' | 'building_collapse' | 'road_blockage' | 'other';
export type PoliceCategory =
  | 'theft'
  | 'assault'
  | 'domestic_violence'
  | 'traffic_accident'
  | 'fire'
  | 'medical_emergency'
  | 'missing_person'
  | 'suspicious_activity'
  | 'harassment'
  | 'other';
export type SelfSeverity = 'low' | 'medium' | 'high' | 'life_threatening';
export type MediaKind = 'image' | 'video' | 'audio';

/** The reported incident POINT. Never an area. */
export interface IncidentLocationInput {
  longitude: number;
  latitude: number;
  accuracyMeters?: number;
  source: LocationSource;
  address?: string;
}

export interface MediaInput {
  kind: MediaKind;
  publicId: string;
  secureUrl: string;
  format?: string;
  bytes?: number;
  durationSeconds?: number;
}

export interface DisasterReportInput {
  category: DisasterCategory;
  description: string;
  selfSeverity?: SelfSeverity;
  location: IncidentLocationInput;
  media: MediaInput[];
}

export interface PoliceReportInput {
  category: PoliceCategory;
  description: string;
  location: IncidentLocationInput;
  media: MediaInput[];
}

export interface RegisterInput {
  phone: string;
  password: string;
  displayName: string;
  email?: string;
  language?: Language;
}

export interface DeviceInput {
  installationId: string;
  platform: 'android' | 'ios';
  fcmToken: string;
  appVersion?: string;
  osVersion?: string;
  locale?: string;
  permissions?: {
    notifications?: 'granted' | 'denied' | 'not_determined';
    criticalAlerts?: 'granted' | 'denied' | 'not_determined';
    location?: 'none' | 'when_in_use' | 'always';
  };
}

export interface ListQuery {
  limit?: number;
  cursor?: string;
}

const READ_RETRIES = 2;

async function page<S extends z.ZodType>(
  client: ApiClient,
  path: string,
  item: S,
  query: Record<string, string | number | boolean | undefined>,
  options: { auth?: boolean } = {},
): Promise<Page<z.output<S>>> {
  const response = await client.request(path, { schema: z.array(item), query, retries: READ_RETRIES, ...options });
  const meta = pageMetaSchema.safeParse(response.meta);
  return {
    items: response.data,
    meta: meta.success ? meta.data : { limit: response.data.length, count: response.data.length, hasMore: false, nextCursor: null },
  };
}

/** Only fields that are set, so optional values are omitted rather than sent as `undefined`/empty. */
function compact<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined && v !== '')) as T;
}

export function createEndpoints(client: ApiClient) {
  return {
    auth: {
      async register(input: RegisterInput) {
        return (await client.request('/auth/register', { method: 'POST', auth: false, body: compact(input), schema: authResultSchema })).data;
      },
      async login(identifier: string, password: string) {
        return (await client.request('/auth/login', { method: 'POST', auth: false, body: { identifier, password }, schema: authResultSchema })).data;
      },
      async logout(installationId?: string) {
        return (await client.request('/auth/logout', { method: 'POST', body: compact({ installationId }), schema: messageSchema, timeoutMs: 8000 })).data;
      },
      async logoutAll() {
        return (await client.request('/auth/logout-all', { method: 'POST', schema: messageSchema.extend({ sessionsRevoked: z.number().optional() }) })).data;
      },
      async forgotPassword(identifier: string) {
        return (await client.request('/auth/password/forgot', { method: 'POST', auth: false, body: { identifier }, schema: messageSchema })).data;
      },
      async resetPassword(identifier: string, code: string, newPassword: string) {
        return (await client.request('/auth/password/reset', { method: 'POST', auth: false, body: { identifier, code, newPassword }, schema: messageSchema })).data;
      },
      async changePassword(currentPassword: string, newPassword: string) {
        return (await client.request('/auth/password/change', { method: 'POST', body: { currentPassword, newPassword }, schema: messageSchema })).data;
      },
    },

    profile: {
      async me() {
        return (await client.request('/me', { schema: profileSchema, retries: READ_RETRIES })).data;
      },
      async update(input: { displayName?: string; language?: Language }) {
        return (await client.request('/me', { method: 'PATCH', body: compact(input), schema: profileSchema })).data;
      },
      async registerDevice(input: DeviceInput) {
        return (await client.request('/me/devices', { method: 'PUT', body: compact(input), schema: deviceSchema, retries: READ_RETRIES })).data;
      },
    },

    reports: {
      /**
       * `idempotencyKey` is generated once per report and re-sent on every retry, so a retry
       * after a lost response returns the original report (200 + Idempotent-Replayed) instead
       * of creating a duplicate. That is what makes `retries` safe here.
       */
      async createDisaster(input: DisasterReportInput, idempotencyKey: string) {
        const response = await client.request('/reports/disaster', {
          method: 'POST',
          body: input,
          headers: { 'Idempotency-Key': idempotencyKey },
          schema: disasterReportSchema,
          retries: 2,
          timeoutMs: 30_000,
        });
        return { report: response.data, replayed: response.headers.get('idempotent-replayed') === 'true' };
      },
      async createPolice(input: PoliceReportInput, idempotencyKey: string) {
        const response = await client.request('/reports/police', {
          method: 'POST',
          body: input,
          headers: { 'Idempotency-Key': idempotencyKey },
          schema: policeReportSchema,
          retries: 2,
          timeoutMs: 30_000,
        });
        return { report: response.data, replayed: response.headers.get('idempotent-replayed') === 'true' };
      },
      listDisaster(query: ListQuery & { status?: string } = {}) {
        return page(client, '/reports/disaster/mine', disasterReportSchema, { limit: 20, ...query });
      },
      listPolice(query: ListQuery & { status?: string } = {}) {
        return page(client, '/reports/police/mine', policeReportSchema, { limit: 20, ...query });
      },
      async getDisaster(id: string) {
        return (await client.request(`/reports/disaster/${encodeURIComponent(id)}`, { schema: disasterReportSchema, retries: READ_RETRIES })).data;
      },
      async getPolice(id: string) {
        return (await client.request(`/reports/police/${encodeURIComponent(id)}`, { schema: policeReportSchema, retries: READ_RETRIES })).data;
      },
      async cancelDisaster(id: string) {
        return (await client.request(`/reports/disaster/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: {}, schema: disasterReportSchema })).data;
      },
      async respondDisaster(id: string, message: string) {
        return (await client.request(`/reports/disaster/${encodeURIComponent(id)}/respond`, { method: 'POST', body: { message }, schema: disasterReportSchema })).data;
      },
    },

    notifications: {
      list(query: ListQuery & { unread?: boolean } = {}) {
        const { unread, ...rest } = query;
        return page(client, '/notifications', notificationSchema, { limit: 20, ...rest, ...(unread === undefined ? {} : { unread: String(unread) }) });
      },
      async unreadCount() {
        return (await client.request('/notifications/unread-count', { schema: z.object({ unread: z.number() }), retries: READ_RETRIES })).data.unread;
      },
      async markRead(id: string) {
        return (await client.request(`/notifications/${encodeURIComponent(id)}/read`, { method: 'POST', schema: notificationSchema })).data;
      },
      async markAllRead() {
        return (await client.request('/notifications/read-all', { method: 'POST', schema: z.object({ marked: z.number() }) })).data;
      },
      /** Best-effort: tells officials a push arrived / was opened. Never retried, never blocks. */
      async receipt(deliveryId: string, event: 'received' | 'opened') {
        await client.request(`/notifications/deliveries/${encodeURIComponent(deliveryId)}/receipt`, { method: 'POST', body: { event }, schema: z.object({ status: z.string() }) });
      },
    },

    alerts: {
      /**
       * Public, sent WITHOUT the bearer token: alerts in force now. The app compares their zones
       * with its own position (via zones.active with a point, also anonymous), so the server is
       * never told who is where.
       */
      async active() {
        return (await client.request('/alerts/active', { auth: false, schema: z.array(publicAlertSchema), retries: READ_RETRIES })).data;
      },
      /** By the id of the original alert or of any update (push `data.alertId` / inbox `related.id`). */
      async get(id: string) {
        return (await client.request(`/alerts/${encodeURIComponent(id)}`, { auth: false, schema: publicAlertSchema, retries: READ_RETRIES })).data;
      },
    },

    zones: {
      /**
       * Public: approved, currently valid danger zones; with a point, only those containing it.
       * Sent WITHOUT the bearer token on purpose, so a location lookup is never tied to an identity.
       */
      active(query: { lng?: number; lat?: number; limit?: number } = {}) {
        return page(client, '/zones/active', zoneSchema, { limit: 50, ...query }, { auth: false });
      },
      async get(id: string) {
        return (await client.request(`/zones/active/${encodeURIComponent(id)}`, { auth: false, schema: zoneSchema, retries: READ_RETRIES })).data;
      },
    },
  };
}

export type Endpoints = ReturnType<typeof createEndpoints>;
