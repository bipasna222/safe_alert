import { api, request, setAccessToken, type PageMeta } from './client';
import type { AuditEntry, LoginResult, Me, MyAssignment, Officer, OfficerAssignment, OutcomeCode, PoliceCase, PoliceStats, Priority, RevealedContact, Role, Staff, Station, Tracking } from './types';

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

export const stats = { get: async (stationId?: string) => (await api.get<PoliceStats>('/police/stats', stationId ? { stationId } : undefined)).data };
export const stations = { list: () => page<Station>(api.get<Station[]>('/stations', { limit: 100 })) };

export interface CaseFilters { status?: string; priority?: string; category?: string; isSos?: 'true' | 'false'; open?: 'true' | 'false'; stationId?: string; sortBy?: 'priorityRank' | 'createdAt'; order?: 'asc' | 'desc'; cursor?: string; limit?: number }
type CaseAction = 'start-verification' | 'triage' | 'assign' | 'reassign' | 'reject' | 'acknowledge' | 'decline' | 'status' | 'resolve' | 'close';
export const cases = {
  list: (filters: CaseFilters = {}) => page<PoliceCase>(api.get<PoliceCase[]>('/police/cases', { limit: 20, ...filters })),
  get: async (id: string) => (await api.get<PoliceCase>(`/police/cases/${id}`)).data,
  action: async (id: string, action: CaseAction, body: object = {}) => (await api.post<PoliceCase>(`/police/cases/${id}/${action}`, body)).data,
  startVerification: (id: string) => cases.action(id, 'start-verification'),
  verify: (id: string, input: { priority: Priority; category?: string; note?: string }) => cases.action(id, 'triage', input),
  reject: (id: string, reason: string) => cases.action(id, 'reject', { reason }),
  assign: (id: string, officerId: string, role: 'primary' | 'support' = 'primary') => cases.action(id, 'assign', { officerId, role }),
  reassign: (id: string, officerId: string, reason: string) => cases.action(id, 'reassign', { officerId, reason }),
  acknowledge: (id: string) => cases.action(id, 'acknowledge'),
  decline: (id: string, reason: string) => cases.action(id, 'decline', { reason }),
  progress: (id: string, status: 'en_route' | 'on_scene', note?: string) => cases.action(id, 'status', { status, ...(note ? { note } : {}) }),
  resolve: (id: string, outcomeCode: OutcomeCode, note: string) => cases.action(id, 'resolve', { outcomeCode, note }),
  complete: (id: string, note?: string) => cases.action(id, 'close', note ? { note } : {}),
  note: async (id: string, text: string, visibility: 'internal' | 'reporter' = 'internal') => (await api.post<unknown>(`/police/cases/${id}/notes`, { text, visibility })).data,
  reveal: async (id: string, reason: string) => (await api.post<RevealedContact>(`/police/cases/${id}/reveal-reporter`, { reason })).data,
  tracking: async (id: string) => (await api.get<Tracking>(`/police/cases/${id}/tracking`)).data,
  mine: () => page<MyAssignment>(api.get<MyAssignment[]>('/police/me/assignments', { limit: 50 })),
};

export const officers = {
  list: (filters: { stationId?: string; dutyStatus?: string; available?: 'true' | 'false'; cursor?: string; limit?: number } = {}) => page<Officer>(api.get<Officer[]>('/police/officers', { limit: 100, ...filters })),
  history: (id: string, cursor?: string) => page<OfficerAssignment>(api.get<OfficerAssignment[]>(`/police/officers/${id}/assignments`, { limit: 25, ...(cursor ? { cursor } : {}) })),
  myDuty: async () => (await api.get<Officer>('/police/me/duty')).data,
  setDuty: async (dutyStatus: Officer['dutyStatus'], location?: { longitude: number; latitude: number; accuracyMeters?: number }) =>
    (await request<Officer>('PUT', '/police/me/duty', { body: { dutyStatus, ...(location ? { location } : {}) } })).data,
};

export interface StaffInput { role: Extract<Role, 'dispatcher' | 'police_officer'>; email: string; displayName: string; police: { stationIds: string[]; badgeNumber: string; rank?: string } }
export const staff = {
  list: (filters: { role?: string; status?: string; cursor?: string } = {}) => page<Staff>(api.get<Staff[]>('/staff', { limit: 50, ...filters })),
  create: async (input: StaffInput) => (await api.post<{ staff: Staff; temporaryPassword: string }>('/staff', input)).data,
  setStatus: async (id: string, status: 'active' | 'disabled', reason: string) => (await api.patch<Staff>(`/staff/${id}/status`, { status, reason })).data,
  resetPassword: async (id: string) => (await api.post<{ temporaryPassword: string }>(`/staff/${id}/reset-password`, {})).data,
};

export const audit = {
  list: (filters: { action?: string; outcome?: string; from?: string; to?: string; targetId?: string; cursor?: string } = {}) => page<AuditEntry>(api.get<AuditEntry[]>('/audit-logs', { limit: 25, ...filters })),
};
