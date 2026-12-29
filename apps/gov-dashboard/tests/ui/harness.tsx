import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import type { Me, Permission, Role } from '../../src/api/types';
import { AppRoutes, Providers, createQueryClient } from '../../src/app/App';

export const ADMIN_PERMISSIONS: Permission[] = ['disaster_report:review', 'disaster_report:verify', 'reporter:reveal_government', 'dashboard:read', 'zone:read', 'zone:draft', 'zone:approve', 'alert:read', 'alert:issue', 'audit:read'];
export const VERIFIER_PERMISSIONS: Permission[] = ['disaster_report:review', 'disaster_report:verify', 'dashboard:read', 'zone:read', 'zone:draft', 'alert:read'];

export const me = (role: Role = 'government_admin', over: Partial<Me> = {}): Me => ({
  id: 'u-admin-1', role, displayName: role === 'government_admin' ? 'Asha Admin' : 'Vik Verifier', mustChangePassword: false,
  permissions: role === 'government_admin' ? ADMIN_PERMISSIONS : role === 'government_verifier' ? VERIFIER_PERMISSIONS : [], ...over,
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
    'GET /gov/stats': { data: { reports: { total: 0, pending: 0, verified: 0, rejected: 0, resolved: 0, duplicate: 0, cancelled: 0, byStatus: {} }, reportsPerDay: [], zones: { active: 0, pendingApproval: 0, drafts: 0 }, alerts: { active: 0, last24Hours: 0 }, generatedAt: new Date().toISOString() } },
    'GET /gov/reports': page([]),
    'GET /gov/zones': page([]),
    'GET /gov/alerts': page([]),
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

export function renderApp(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Providers client={createQueryClient()}>
        <AppRoutes />
      </Providers>
    </MemoryRouter>,
  );
}
