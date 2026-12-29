import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import type { Me, Officer, Permission, PoliceCase, PoliceStats, Role } from '../../src/api/types';
import { AppRoutes, Providers, createQueryClient } from '../../src/app/App';

export const ADMIN_PERMISSIONS: Permission[] = ['police_case:read', 'police_case:triage', 'police_case:assign', 'police_case:close', 'police_case:note', 'reporter:reveal_police', 'officer:read_availability', 'officer:update_own_duty', 'officer:track', 'police_dashboard:read', 'station:read', 'station:manage', 'staff:manage', 'audit:read'];
export const DISPATCHER_PERMISSIONS: Permission[] = ['police_case:read', 'police_case:triage', 'police_case:assign', 'police_case:close', 'police_case:note', 'reporter:reveal_police', 'officer:read_availability', 'officer:update_own_duty', 'officer:track', 'police_dashboard:read', 'station:read'];
export const OFFICER_PERMISSIONS: Permission[] = ['police_case:read', 'police_case:field_update', 'police_case:note', 'reporter:reveal_police', 'officer:update_own_duty', 'station:read'];

const NAMES: Partial<Record<Role, string>> = { police_admin: 'Prakash Admin', dispatcher: 'Dipa Dispatcher', police_officer: 'Hari Karki' };
export const me = (role: Role = 'dispatcher', over: Partial<Me> = {}): Me => ({
  id: role === 'police_officer' ? 'officer-1' : 'u-disp-1', role, displayName: NAMES[role] ?? 'Someone', mustChangePassword: false,
  permissions: role === 'police_admin' ? ADMIN_PERMISSIONS : role === 'dispatcher' ? DISPATCHER_PERMISSIONS : role === 'police_officer' ? OFFICER_PERMISSIONS : [], ...over,
});

export interface Call { method: string; path: string; query: URLSearchParams; body: unknown }
type Reply = { status?: number; data?: unknown; meta?: unknown; error?: { code: string; message: string; details?: unknown } };
type Handler = (call: Call) => Reply | undefined;

const page = (data: unknown[]) => ({ data, meta: { limit: 20, count: data.length, hasMore: false, nextCursor: null, sortBy: 'createdAt', order: 'desc' } });

/**
 * A fake API behind `fetch`. `routes` maps "METHOD /path" (path may end in `*`) to a reply;
 * session restore succeeds as `user` unless it is null. Every call is recorded.
 */
export function mockApi(user: Me | null, routes: Record<string, Reply | Handler> = {}) {
  const calls: Call[] = [];
  const base: Record<string, Reply | Handler> = {
    'POST /auth/refresh': user ? { data: { accessToken: 'token' } } : { status: 401, error: { code: 'AUTH_REQUIRED', message: 'No session' } },
    'GET /me': user ? { data: user } : { status: 401, error: { code: 'AUTH_REQUIRED', message: 'No session' } },
    'POST /auth/logout': { data: { message: 'ok' } },
    'GET /police/stats': { data: stats() },
    'GET /police/cases': page([]),
    'GET /police/officers': page([]),
    'GET /police/me/assignments': page([]),
    'GET /police/me/duty': { data: officer({ id: 'officer-1', dutyStatus: 'off_duty', available: false }) },
    'GET /stations': page([{ id: 'st-1', name: 'Bagbazar', code: 'KTM-BAG-01', districtCode: 'KTM', location: { type: 'Point', coordinates: [85.32, 27.705] }, status: 'active' }]),
    'GET /staff': page([]),
    'GET /audit-logs': page([]),
    ...routes,
  };
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const method = (init?.method ?? 'GET').toUpperCase();
    const call: Call = { method, path, query: url.searchParams, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const key = `${method} ${path}`;
    const match = base[key] ?? Object.entries(base).find(([k]) => k.endsWith('*') && key.startsWith(k.slice(0, -1)))?.[1];
    const reply = (typeof match === 'function' ? match(call) : match) ?? { status: 404, error: { code: 'NOT_FOUND', message: `No mock for ${key}` } };
    const status = reply.status ?? 200;
    const body = reply.error ? { success: false, error: reply.error } : { success: true, data: reply.data, ...(reply.meta ? { meta: reply.meta } : {}) };
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, find: (method: string, path: string) => calls.filter((c) => c.method === method && c.path === path) };
}
export { page };

export const stats = (over: Partial<PoliceStats['cases']> = {}): PoliceStats => ({
  cases: { total: 0, pending: 0, underVerification: 0, verified: 0, assigned: 0, inProgress: 0, resolved: 0, completed: 0, rejected: 0, other: 0, openSos: 0, byStatus: {}, ...over },
  casesPerDay: [{ date: '2026-12-28', count: 2 }, { date: '2026-12-29', count: 5 }],
  officers: { total: 4, onDuty: 3, available: 2 },
  generatedAt: new Date().toISOString(),
});

export const officer = (over: Partial<Officer> = {}): Officer => ({ id: 'officer-1', displayName: 'Hari Karki', badgeNumber: 'NP-20871', stationIds: ['st-1'], dutyStatus: 'on_duty', activeAssignments: 0, available: true, ...over });

/** A case at Thamel, Kathmandu. */
export const policeCase = (over: Partial<PoliceCase> = {}): PoliceCase => ({
  id: 'case-1', caseNumber: 'PC-2026-000042', stationId: 'st-1', source: 'citizen_report', category: 'theft', priority: 'medium', status: 'new', isSos: false,
  reporterPseudonym: 'Reporter-7F3A', description: 'Motorbike stolen outside the market.', incidentLocation: { type: 'Point', coordinates: [85.3096, 27.7154] }, accuracyMeters: 12, locationSource: 'gps',
  media: [], createdAt: '2026-12-29T04:00:00.000Z', updatedAt: '2026-12-29T04:00:00.000Z', assignments: [], timeline: [], ...over,
});

export function renderApp(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Providers client={createQueryClient()}>
        <AppRoutes />
      </Providers>
    </MemoryRouter>,
  );
}
