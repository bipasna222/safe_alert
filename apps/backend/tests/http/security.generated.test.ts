import SwaggerParser from '@apidevtools/swagger-parser';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildOpenApiDocument } from '../../src/openapi/document.js';
import { pagedEnvelope, successEnvelope } from '../../src/openapi/schemas.js';
import type { RouteSpec } from '../../src/openapi/registry.js';
import { hasPermission } from '../../src/modules/auth/permissions.js';
import { USER_ROLES } from '../../src/modules/users/user.constants.js';
import { createHarness, type TestUser } from '../helpers/harness.js';
import { useTestDatabase } from '../helpers/testDatabase.js';

/**
 * Tests generated FROM the route registry, so a new endpoint is checked automatically and a
 * route cannot be added without a declared access rule.
 */

useTestDatabase();
const h = createHarness();
const routes = h.registry.routes;

// These end or alter the very session the test reuses, so they get dedicated tests instead.
const SESSION_ALTERING = new Set(['logout', 'logoutAll', 'changePassword']);

const SAMPLE_ID = '0123456789abcdef01234567';
const urlFor = (route: RouteSpec) => `/api/v1${route.path.replace(/:[A-Za-z]+/g, SAMPLE_ID)}`;
const call = (route: RouteSpec, bearer?: string) => {
  const req = h.api[route.method](urlFor(route));
  if (bearer) req.set('Authorization', bearer);
  return route.method === 'get' || route.method === 'delete' ? req : req.send({});
};

const permissionOf = (route: RouteSpec) =>
  route.access.type === 'permission' ? route.access.permission : undefined;

const isForbiddenByRole = (res: { status: number; body: { error?: { code?: string } } }) =>
  res.status === 403 && res.body.error?.code === 'FORBIDDEN';

describe('route registry', () => {
  it('declares unique operations and a sane number of them', () => {
    expect(new Set(routes.map((r) => r.operationId)).size).toBe(routes.length);
    expect(routes.length).toBeGreaterThan(55);
  });

  it('uses a known permission in every permission-protected route', () => {
    for (const route of routes) {
      if (route.access.type === 'permission') {
        const permission = permissionOf(route);
        expect(
          permission && USER_ROLES.some((role) => hasPermission(role, permission)),
          route.operationId,
        ).toBe(true);
      }
    }
  });
});

describe('every protected route rejects anonymous callers', () => {
  const protectedRoutes = routes.filter((r) => r.access.type !== 'public');

  it.each(protectedRoutes.map((r) => [`${r.method.toUpperCase()} ${r.path}`, r] as const))(
    '%s → 401',
    async (_name, route) => {
      const res = await call(route);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('AUTH_REQUIRED');
    },
  );

  it.each(protectedRoutes.map((r) => [`${r.method.toUpperCase()} ${r.path}`, r] as const))(
    '%s → 401 with a garbage token',
    async (_name, route) => {
      const res = await call(route, 'Bearer garbage');
      expect(res.status).toBe(401);
    },
  );
});

describe('role-based access matches the permission table for every route', () => {
  // The database is emptied after every test, so users (and their sessions) are per test.
  const users = new Map<string, TestUser>();
  beforeEach(() => users.clear());
  const permissionRoutes = routes.filter(
    (r) => r.access.type === 'permission' && !SESSION_ALTERING.has(r.operationId),
  );

  async function userFor(role: (typeof USER_ROLES)[number]): Promise<TestUser> {
    const existing = users.get(role);
    if (existing) return existing;
    const created = await h.signUp(role);
    users.set(role, created);
    return created;
  }

  it('allows exactly the roles that hold the permission (403 FORBIDDEN for all others)', async () => {
    const failures: string[] = [];
    for (const role of USER_ROLES) {
      const user = await userFor(role);
      for (const route of permissionRoutes) {
        const res = await call(route, user.bearer);
        const permission = permissionOf(route);
        const allowed = permission !== undefined && hasPermission(role, permission);
        if (res.status === 401)
          failures.push(`${role} ${route.method} ${route.path}: unexpected 401`);
        else if (allowed && isForbiddenByRole(res))
          failures.push(`${role} ${route.method} ${route.path}: should be allowed`);
        else if (!allowed && !isForbiddenByRole(res))
          failures.push(
            `${role} ${route.method} ${route.path}: should be FORBIDDEN, got ${res.status}`,
          );
      }
    }
    expect(failures).toEqual([]);
  });

  it('lets every signed-in role through routes declared as merely "authenticated"', async () => {
    const authenticatedRoutes = routes.filter(
      (r) => r.access.type === 'authenticated' && !SESSION_ALTERING.has(r.operationId),
    );
    expect(authenticatedRoutes.length).toBeGreaterThan(0);
    for (const role of USER_ROLES) {
      const user = await userFor(role);
      for (const route of authenticatedRoutes) {
        const res = await call(route, user.bearer);
        expect([401, 403], `${role} ${route.method} ${route.path}`).not.toContain(res.status);
      }
    }
  });

  it('keeps staff-only endpoints away from citizens and the reverse', () => {
    const staffOnly = permissionRoutes.filter((r) => {
      const permission = permissionOf(r);
      return permission !== undefined && !hasPermission('citizen', permission);
    });
    expect(staffOnly.map((r) => r.path)).toEqual(
      expect.arrayContaining([
        '/staff',
        '/gov/reports',
        '/police/cases',
        '/audit-logs',
        '/stations',
      ]),
    );
  });

  it('makes a pending forced password change block every route except the allowed few', async () => {
    const staff = await h.signUp('dispatcher', { mustChangePassword: true });
    const blocked: string[] = [];
    for (const route of routes.filter(
      (r) => r.access.type !== 'public' && !SESSION_ALTERING.has(r.operationId),
    )) {
      const res = await call(route, staff.bearer);
      const lenient =
        route.access.type === 'authenticated' && route.access.allowPasswordChangePending;
      const pendingBlock =
        res.status === 403 && res.body.error?.code === 'PASSWORD_CHANGE_REQUIRED';
      if (lenient && pendingBlock) blocked.push(`${route.path} should be reachable`);
      if (!lenient && !pendingBlock)
        blocked.push(`${route.path} should be blocked, got ${res.status}`);
    }
    expect(blocked).toEqual([]);
  });
});

describe('public routes', () => {
  it('are exactly the expected ones and never demand a token', async () => {
    const publicRoutes = routes.filter((r) => r.access.type === 'public');
    expect(publicRoutes.map((r) => `${r.method} ${r.path}`).sort()).toEqual(
      [
        'get /health',
        'get /health/ready',
        'get /zones/active',
        'get /zones/active/:id',
        // Alerts are public safety information (docs/ARCHITECTURE.md §4 "Public read"); the
        // public shape carries no officials' names, internal reasons or audience figures.
        'get /alerts/active',
        'get /alerts/:id',
        'post /auth/register',
        'post /auth/login',
        'post /auth/staff/login',
        'post /auth/refresh',
        'post /auth/password/forgot',
        'post /auth/password/reset',
      ].sort(),
    );
    for (const route of publicRoutes) {
      // Public means no ACCESS token is demanded (a refresh call may still say "no refresh token").
      const res = await call(route);
      expect(res.body.error?.code, route.path).not.toBe('AUTH_REQUIRED');
    }
  });
});

describe('OpenAPI document', () => {
  const document = buildOpenApiDocument(h.registry);

  it('is a valid OpenAPI 3.1 document', async () => {
    await expect(
      SwaggerParser.validate(JSON.parse(JSON.stringify(document))),
    ).resolves.toBeDefined();
    expect(document.openapi).toBe('3.1.0');
  });

  it('documents every registered route exactly once', () => {
    const paths = document.paths as Record<string, Record<string, { operationId: string }>>;
    for (const route of routes) {
      const openApiPath = route.path.replace(/:([A-Za-z]+)/g, '{$1}');
      expect(paths[openApiPath]?.[route.method]?.operationId, `${route.method} ${route.path}`).toBe(
        route.operationId,
      );
    }
    const documented = Object.values(paths).reduce(
      (count, item) => count + Object.keys(item).length,
      0,
    );
    expect(documented).toBe(routes.length);
  });

  it('marks protected routes with bearer security and public ones without', () => {
    const paths = document.paths as Record<string, Record<string, { security?: unknown[] }>>;
    for (const route of routes) {
      const operation = paths[route.path.replace(/:([A-Za-z]+)/g, '{$1}')]?.[route.method];
      expect((operation?.security?.length ?? 0) > 0, route.operationId).toBe(
        route.access.type !== 'public',
      );
    }
  });

  it('has an example for every success response, and every example matches its declared schema', () => {
    const problems: string[] = [];
    for (const route of routes) {
      for (const [status, response] of Object.entries(route.responses)) {
        if (!response.schema) continue;
        if (response.example === undefined) {
          problems.push(`${route.operationId} ${status}: missing example`);
          continue;
        }
        const envelope = response.paged
          ? pagedEnvelope(response.schema)
          : successEnvelope(response.schema);
        const parsed = envelope.safeParse(response.example);
        if (!parsed.success) {
          problems.push(
            `${route.operationId} ${status}: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`,
          );
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('is served as JSON and through Swagger UI', async () => {
    const json = await h.api.get('/api/v1/openapi.json');
    expect(json.status).toBe(200);
    expect(json.body.info.title).toBe('SafeAlert API');
    const ui = await h.api.get('/api/docs/');
    expect(ui.status).toBe(200);
    expect(ui.text).toContain('swagger-ui');
  });

  it('can be switched off', async () => {
    const off = createHarness({ docsEnabled: false });
    expect((await off.api.get('/api/v1/openapi.json')).status).toBe(404);
    expect((await off.api.get('/api/docs/')).status).toBe(404);
  });
});
