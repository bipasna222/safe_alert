import { api, request, setAccessToken, type PageMeta } from './client';
import type { Alert, AlertLevel, AlertRecord, AuditEntry, GovReport, Localized, LoginResult, Me, PolygonGeometry, RevealedContact, Stats, Zone } from './types';

export interface Page<T> { items: T[]; meta: PageMeta }
const page = async <T>(promise: ReturnType<typeof api.get<T[]>>): Promise<Page<T>> => {
  const { data, meta } = await promise;
  return { items: data, meta: meta as PageMeta };
};

export const auth = {
  async login(email: string, password: string): Promise<LoginResult> {
    const { data } = await request<LoginResult>('POST', '/auth/staff/login', { auth: false, body: { email, password, refreshTransport: 'cookie' } });
    setAccessToken(data.tokens.accessToken);
    return data;
  },
  async logout(): Promise<void> {
    try {
      await api.post('/auth/logout', {});
    } finally {
      setAccessToken(null);
    }
  },
  changePassword: (currentPassword: string, newPassword: string) => api.post<{ message: string }>('/auth/password/change', { currentPassword, newPassword }),
  me: async () => (await api.get<Me>('/me')).data,
};

export const stats = { get: async () => (await api.get<Stats>('/gov/stats')).data };

export interface ReportFilters { status?: string; category?: string; from?: string; to?: string; order?: 'asc' | 'desc'; cursor?: string; limit?: number }
export const reports = {
  list: (filters: ReportFilters = {}) => page<GovReport>(api.get<GovReport[]>('/gov/reports', { limit: 20, ...filters })),
  get: async (id: string) => (await api.get<GovReport>(`/gov/reports/${id}`)).data,
  action: async (id: string, action: 'start-review' | 'verify' | 'reject' | 'request-info' | 'duplicate' | 'resolve', body: object = {}) => (await api.post<GovReport>(`/gov/reports/${id}/${action}`, body)).data,
  reveal: async (id: string, reason: string) => (await api.post<RevealedContact>(`/gov/reports/${id}/reveal-reporter`, { reason })).data,
};

export interface ZoneFilters { status?: string; hazardType?: string; severity?: string; includeGeometry?: boolean; cursor?: string; limit?: number }
export interface ZoneInput { title: string; description?: string; hazardType: string; severity: string; geometry: PolygonGeometry; evidenceReportIds?: string[] }
export const zones = {
  list: (filters: ZoneFilters = {}) => page<Zone>(api.get<Zone[]>('/gov/zones', { limit: 20, ...filters, ...(filters.includeGeometry ? { includeGeometry: 'true' } : {}) })),
  get: async (id: string) => (await api.get<Zone>(`/gov/zones/${id}`)).data,
  create: async (input: ZoneInput) => (await api.post<Zone>('/gov/zones', input)).data,
  update: async (id: string, input: Partial<ZoneInput>) => (await api.patch<Zone>(`/gov/zones/${id}`, input)).data,
  discard: (id: string) => api.delete(`/gov/zones/${id}`),
  submit: async (id: string, validUntil: string) => (await api.post<Zone>(`/gov/zones/${id}/submit`, { validUntil })).data,
  returnToDraft: async (id: string, comment: string) => (await api.post<Zone>(`/gov/zones/${id}/return`, { comment })).data,
  approve: async (id: string, note?: string) => (await api.post<Zone>(`/gov/zones/${id}/approve`, note ? { note } : {})).data,
  amend: async (id: string) => (await api.post<Zone>(`/gov/zones/${id}/amend`, {})).data,
  lift: async (id: string, reason: string) => (await api.post<Zone>(`/gov/zones/${id}/lift`, { reason })).data,
};

export interface AlertInput { zoneId: string; level: AlertLevel; title: Localized; body: Localized; instructions?: Localized; informDistrictCodes: string[]; expiresAt?: string; confirm?: boolean }
export const alerts = {
  list: (filters: { status?: string; level?: string; zoneId?: string; cursor?: string } = {}) => page<AlertRecord>(api.get<AlertRecord[]>('/gov/alerts', { limit: 20, ...filters })),
  get: async (id: string) => (await api.get<Alert>(`/gov/alerts/${id}`)).data,
  issue: async (input: AlertInput) => (await api.post<Alert>('/gov/alerts', input)).data,
  update: async (id: string, input: { level?: AlertLevel; title?: Localized; body?: Localized; instructions?: Localized; confirm?: boolean }) => (await api.post<Alert>(`/gov/alerts/${id}/update`, input)).data,
  cancel: async (id: string, input: { type: 'all_clear' | 'correction'; reason: string; message?: Localized }) => (await api.post<Alert>(`/gov/alerts/${id}/cancel`, input)).data,
};

export const audit = {
  list: (filters: { action?: string; outcome?: string; from?: string; to?: string; cursor?: string } = {}) => page<AuditEntry>(api.get<AuditEntry[]>('/audit-logs', { limit: 25, ...filters })),
};
