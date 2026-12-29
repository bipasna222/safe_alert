import { describe, expect, it } from 'vitest';
import { AuditLogModel } from '../../src/modules/audit/auditLog.model.js';
import { NotificationModel } from '../../src/modules/notifications/notification.model.js';
import { UserLocationModel } from '../../src/modules/users/userLocation.model.js';
import { ROLE_PERMISSIONS } from '../../src/modules/auth/permissions.js';
import { USER_ROLES } from '../../src/modules/users/user.constants.js';
import { createHarness, PASSWORD, type TestUser } from '../helpers/harness.js';
import { approvedZone } from '../helpers/govFlows.js';
import { useTestDatabase } from '../helpers/testDatabase.js';

useTestDatabase();
const h = createHarness();
const location = { longitude: 85.324, latitude: 27.7172, accuracyMeters: 12 };
const report = async (citizen: TestUser) =>
  (
    await h
      .as(citizen)
      .post('/reports/disaster', {
        category: 'flood',
        description: 'River is overflowing.',
        location,
      })
  ).body.data.id as string;

describe('permissions in the profile', () => {
  it('returns exactly the permissions of the role, so a UI never has to guess', async () => {
    for (const role of USER_ROLES) {
      const user = await h.signUp(role);
      const me = (await h.as(user).get('/me')).body.data as { permissions: string[] };
      expect([...me.permissions].sort()).toEqual([...ROLE_PERMISSIONS[role]].sort());
    }
  });

  it('gives only the Government Admin the power to approve zones and issue alerts', async () => {
    const perms = async (role: (typeof USER_ROLES)[number]) =>
      (await h.as(await h.signUp(role)).get('/me')).body.data.permissions as string[];
    expect(await perms('government_admin')).toEqual(
      expect.arrayContaining(['zone:approve', 'alert:issue', 'zone:draft', 'dashboard:read']),
    );
    const verifier = await perms('government_verifier');
    expect(verifier).toEqual(expect.arrayContaining(['zone:draft', 'alert:read']));
    expect(verifier).not.toContain('zone:approve');
    expect(verifier).not.toContain('alert:issue');
    for (const role of ['citizen', 'dispatcher', 'police_officer', 'police_admin'] as const) {
      const list = await perms(role);
      expect(
        list.some((p) => p.startsWith('zone:') || p.startsWith('alert:') || p === 'dashboard:read'),
        role,
      ).toBe(false);
    }
  });
});

describe('resolving a verified report', () => {
  it('marks the incident resolved, tells the reporter and audits it; only verified reports qualify', async () => {
    const citizen = await h.signUp('citizen');
    const verifier = await h.signUp('government_verifier');
    const id = await report(citizen);
    expect((await h.as(verifier).post(`/gov/reports/${id}/resolve`, {})).status).toBe(409); // not verified yet
    await h.as(verifier).post(`/gov/reports/${id}/start-review`);
    await h.as(verifier).post(`/gov/reports/${id}/verify`, {});
    const done = await h
      .as(verifier)
      .post(`/gov/reports/${id}/resolve`, { note: 'Road reopened.' });
    expect(done.body.data.status).toBe('resolved');
    expect((await h.as(citizen).get(`/reports/disaster/${id}`)).body.data).toMatchObject({
      status: 'resolved',
      canCancel: false,
    });
    expect(
      await NotificationModel.countDocuments({
        user: citizen._id,
        body: 'The incident you reported has been marked as resolved. Thank you.',
      }),
    ).toBe(1);
    expect(await AuditLogModel.countDocuments({ action: 'report.resolve' })).toBe(1);
    expect((await h.as(verifier).post(`/gov/reports/${id}/resolve`, {})).body.error.code).toBe(
      'ALREADY_IN_STATE',
    );
    expect((await h.as(citizen).post(`/gov/reports/${id}/resolve`, {})).status).toBe(403);
  });
});

describe('GET /gov/stats', () => {
  it('counts reports by status, per day, plus zones and alerts', async () => {
    const citizen = await h.signUp('citizen');
    const verifier = await h.signUp('government_verifier');
    const admin = await h.signUp('government_admin');
    const second = await h.signUp('government_admin');
    const ids = [
      await report(citizen),
      await report(citizen),
      await report(citizen),
      await report(citizen),
      await report(citizen),
    ];
    const review = (id: string) => h.as(verifier).post(`/gov/reports/${id}/start-review`);
    for (const id of ids.slice(0, 4)) await review(id);
    await h.as(verifier).post(`/gov/reports/${ids[0]}/verify`, {});
    await h.as(verifier).post(`/gov/reports/${ids[1]}/verify`, {});
    await h.as(verifier).post(`/gov/reports/${ids[1]}/resolve`, {});
    await h.as(verifier).post(`/gov/reports/${ids[2]}/reject`, { reason: 'Photo does not match.' });
    // ids[3] stays under review, ids[4] stays submitted

    const zoneId = await approvedZone(h, verifier, second);
    await h.as(verifier).post('/gov/zones', {
      title: 'Draft only',
      hazardType: 'fire',
      severity: 'low',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [85.5, 27.6],
            [85.52, 27.6],
            [85.52, 27.62],
            [85.5, 27.62],
            [85.5, 27.6],
          ],
        ],
      },
    });
    await h
      .as(admin)
      .post('/gov/alerts', {
        zoneId,
        level: 'info',
        title: { en: 'FYI' },
        body: { en: 'Heavy rain is expected.' },
      });

    const stats = (await h.as(admin).get('/gov/stats')).body.data;
    expect(stats.reports).toMatchObject({
      total: 5,
      pending: 2,
      verified: 1,
      rejected: 1,
      resolved: 1,
    });
    expect(stats.zones).toEqual({ active: 1, pendingApproval: 0, drafts: 1 });
    expect(stats.alerts).toEqual({ active: 1, last24Hours: 1 });
    expect(stats.reportsPerDay).toHaveLength(14);
    expect(
      stats.reportsPerDay.reduce((sum: number, d: { count: number }) => sum + d.count, 0),
    ).toBe(5);
    expect(JSON.stringify(stats)).not.toMatch(/phone|email|citizen/i); // counts only
  });

  it('is closed to police and citizens', async () => {
    for (const role of ['citizen', 'dispatcher', 'police_admin', 'police_officer'] as const) {
      expect((await h.as(await h.signUp(role)).get('/gov/stats')).status, role).toBe(403);
    }
  });
});

describe('sharing my location (alert targeting)', () => {
  it('keeps one position per citizen, replaced on each update, erased on withdrawal', async () => {
    const citizen = await h.signUp('citizen');
    expect(
      (await h.as(citizen).put('/me/location', { longitude: 85.3, latitude: 27.7 })).status,
    ).toBe(200);
    expect(
      (
        await h
          .as(citizen)
          .put('/me/location', { longitude: 85.4, latitude: 27.8, accuracyMeters: 10 })
      ).status,
    ).toBe(200);
    const stored = await UserLocationModel.find({ user: citizen._id }).lean();
    expect(stored).toHaveLength(1);
    expect(stored[0]?.location.coordinates).toEqual([85.4, 27.8]);
    expect((await h.as(citizen).delete('/me/location')).status).toBe(200);
    expect(await UserLocationModel.countDocuments({ user: citizen._id })).toBe(0);
  });

  it('validates coordinates, is citizens-only, and is never returned by any endpoint', async () => {
    const citizen = await h.signUp('citizen');
    expect(
      (await h.as(citizen).put('/me/location', { longitude: 27.7, latitude: 85.3 })).status,
    ).toBe(400); // swapped
    expect((await h.as(citizen).put('/me/location', { longitude: 85.3 })).status).toBe(400);
    expect(
      (await h.as(citizen).put('/me/location', { longitude: 85.3, latitude: 27.7, userId: 'x' }))
        .status,
    ).toBe(400);
    for (const role of ['dispatcher', 'government_admin'] as const) {
      expect(
        (await h.as(await h.signUp(role)).put('/me/location', { longitude: 85.3, latitude: 27.7 }))
          .status,
      ).toBe(403);
    }
    await h.as(citizen).put('/me/location', { longitude: 85.3, latitude: 27.7 });
    expect(JSON.stringify((await h.as(citizen).get('/me')).body)).not.toMatch(/85\.3/);
  });

  it('expires automatically (a TTL index is declared)', async () => {
    const indexes = await UserLocationModel.collection.indexes();
    expect(indexes.find((i) => i.key.capturedAt === 1)?.expireAfterSeconds).toBe(24 * 3600);
  });
});

describe('dashboard session cookie (refresh token never visible to scripts)', () => {
  const login = (staff: TestUser, transport?: string) =>
    h.api
      .post('/api/v1/auth/staff/login')
      .send({
        email: staff.identifier,
        password: PASSWORD,
        ...(transport ? { refreshTransport: transport } : {}),
      });
  const cookieOf = (res: { headers: Record<string, unknown> }) =>
    ((res.headers['set-cookie'] as string[] | undefined) ?? []).find((c) =>
      c.startsWith('safealert_refresh='),
    );

  it('sets an HttpOnly SameSite=Strict cookie scoped to the auth path and keeps the token out of the JSON', async () => {
    const staff = await h.signUp('government_admin');
    const res = await login(staff, 'cookie');
    expect(res.status).toBe(200);
    expect(res.body.data.tokens.accessToken).toBeTruthy();
    expect(res.body.data.tokens.refreshToken).toBeUndefined();
    const cookie = cookieOf(res)!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
    expect(JSON.stringify(res.body)).not.toContain(cookie.split(';')[0]!.split('=')[1]!);
  });

  it('still returns the token in the body by default (mobile)', async () => {
    const staff = await h.signUp('dispatcher');
    const res = await login(staff);
    expect(res.body.data.tokens.refreshToken).toBeTruthy();
    expect(cookieOf(res)).toBeUndefined();
  });

  it('refreshes from the cookie only with the client header, rotating it, and clears it on failure and logout', async () => {
    const staff = await h.signUp('government_admin');
    const res = await login(staff, 'cookie');
    const cookie = cookieOf(res)!.split(';')[0]!;

    const noHeader = await h.api.post('/api/v1/auth/refresh').set('Cookie', cookie).send({});
    expect(noHeader.status).toBe(403);
    expect(noHeader.body.error.code).toBe('CLIENT_HEADER_REQUIRED');
    expect((await h.api.post('/api/v1/auth/refresh').send({})).body.error.code).toBe(
      'AUTH_REFRESH_INVALID',
    ); // no cookie, no body

    const refreshed = await h.api
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie)
      .set('X-SafeAlert-Client', 'dashboard')
      .send({});
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.data.refreshToken).toBeUndefined();
    const rotated = cookieOf(refreshed)!;
    expect(rotated.split(';')[0]).not.toBe(cookie);
    expect(
      (await h.as({ bearer: `Bearer ${refreshed.body.data.accessToken}` } as TestUser).get('/me'))
        .status,
    ).toBe(200);

    // replaying the OLD cookie is theft: the session dies and the cookie is cleared
    const replay = await h.api
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie)
      .set('X-SafeAlert-Client', 'dashboard')
      .send({});
    expect(replay.status).toBe(401);
    expect(cookieOf(replay)).toMatch(/Expires=Thu, 01 Jan 1970/);

    const again = await login(staff, 'cookie');
    const out = await h.api
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${again.body.data.tokens.accessToken}`)
      .send({});
    expect(cookieOf(out)).toMatch(/Expires=Thu, 01 Jan 1970/);
  });

  it('allows credentialed CORS only for the allow-listed dashboard origin', async () => {
    const allowed = await h.api
      .options('/api/v1/auth/refresh')
      .set('Origin', 'https://police.example.test')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'x-safealert-client');
    expect(allowed.headers['access-control-allow-credentials']).toBe('true');
    expect(allowed.headers['access-control-allow-origin']).toBe('https://police.example.test');
    const denied = await h.api
      .options('/api/v1/auth/refresh')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });
});
