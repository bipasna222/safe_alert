import { describe, expect, it } from 'vitest';
import { createRootAdmin } from '../../src/modules/auth/rootAdmin.service.js';
import { AuditLogModel } from '../../src/modules/audit/auditLog.model.js';
import { GovernmentAuthorityModel } from '../../src/modules/government/governmentAuthority.model.js';
import { PoliceOfficerModel } from '../../src/modules/police/policeOfficer.model.js';
import { PoliceStationModel } from '../../src/modules/police/policeStation.model.js';
import { SessionModel } from '../../src/modules/auth/session.model.js';
import { UserModel } from '../../src/modules/users/user.model.js';
import { createHarness } from '../helpers/harness.js';
import { square } from '../helpers/factories.js';
import { useTestDatabase } from '../helpers/testDatabase.js';

useTestDatabase();
const h = createHarness();

const stationBody = (overrides: Record<string, unknown> = {}) => ({
  name: 'Bagbazar Police Station',
  code: 'ktm-bag-01',
  districtCode: 'KTM',
  location: { longitude: 85.3206, latitude: 27.7054 },
  ...overrides,
});
const authority = {
  authorityName: 'District Administration Office, Kaski',
  level: 'district',
  designation: 'Disaster Officer',
  districtCodes: ['KAS'],
};
const staffBody = (role: string, email: string, extra: Record<string, unknown> = {}) => ({
  role,
  email,
  displayName: 'New Person',
  ...extra,
});

async function secondStation() {
  return PoliceStationModel.create({
    name: 'Other Station',
    code: 'OTHER-01',
    districtCode: 'KAS',
    location: { type: 'Point', coordinates: [83.98, 28.21] },
  });
}

describe('stations', () => {
  it('can be created by a Government Admin or Police Admin, not by anyone else', async () => {
    const gov = await h.signUp('government_admin');
    const police = await h.signUp('police_admin');
    const dispatcher = await h.signUp('dispatcher');
    const verifier = await h.signUp('government_verifier');
    const citizen = await h.signUp('citizen');

    const created = await h.as(gov).post('/stations', stationBody());
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({
      code: 'KTM-BAG-01',
      districtCode: 'KTM',
      status: 'active',
      hasJurisdiction: false,
    });
    expect((await h.as(police).post('/stations', stationBody({ code: 'KTM-BAG-02' }))).status).toBe(
      201,
    );
    for (const user of [dispatcher, verifier, citizen]) {
      expect((await h.as(user).post('/stations', stationBody({ code: 'NOPE-01' }))).status).toBe(
        403,
      );
    }
    expect(await AuditLogModel.countDocuments({ action: 'station.create' })).toBe(2);
  });

  it('validates the location and jurisdiction polygon', async () => {
    const gov = await h.signUp('government_admin');
    expect(
      (
        await h
          .as(gov)
          .post('/stations', stationBody({ location: { longitude: 27.7, latitude: 85.3 } }))
      ).status,
    ).toBe(400); // swapped
    const bowTie = {
      type: 'Polygon',
      coordinates: [
        [
          [85.3, 27.7],
          [85.34, 27.74],
          [85.34, 27.7],
          [85.3, 27.74],
          [85.3, 27.7],
        ],
      ],
    };
    const bad = await h.as(gov).post('/stations', stationBody({ jurisdiction: bowTie }));
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body.error.details)).toContain('self-intersection');
    expect(
      (await h.as(gov).post('/stations', stationBody({ jurisdiction: square() }))).body.data
        .hasJurisdiction,
    ).toBe(true);
  });

  it('rejects duplicate codes and lists/gets stations for any staff role', async () => {
    const gov = await h.signUp('government_admin');
    const officer = await h.signUp('police_officer');
    await h.as(gov).post('/stations', stationBody({ jurisdiction: square() }));
    const dup = await h.as(gov).post('/stations', stationBody({ code: 'KTM-BAG-01' }));
    expect(dup.status).toBe(409);
    expect(dup.body.error.details).toEqual({ fields: ['code'] });

    const list = await h.as(officer).get('/stations?districtCode=KTM');
    expect(list.status).toBe(200);
    const mine = list.body.data.find((s: { code: string }) => s.code === 'KTM-BAG-01');
    expect(mine).toBeDefined();
    expect(mine.jurisdiction).toBeUndefined(); // lists stay small; the polygon is on the detail endpoint
    const detail = await h.as(officer).get(`/stations/${mine.id}`);
    expect(detail.body.data.jurisdiction.type).toBe('Polygon');
  });

  it('lets a Police Admin update only their own stations', async () => {
    const police = await h.signUp('police_admin');
    const own = await h.defaultStation();
    const other = await secondStation();
    expect(
      (await h.as(police).patch(`/stations/${String(own._id)}`, { phone: '01-4220000' })).status,
    ).toBe(200);
    expect(
      (await h.as(police).patch(`/stations/${String(other._id)}`, { phone: '01-4220000' })).status,
    ).toBe(404);
    const gov = await h.signUp('government_admin');
    expect(
      (await h.as(gov).patch(`/stations/${String(other._id)}`, { phone: '01-4220000' })).status,
    ).toBe(200);
  });
});

describe('POST /staff — provisioning', () => {
  it('lets a Government Admin create a verifier, returning a one-time temporary password', async () => {
    const gov = await h.signUp('government_admin');
    const res = await h
      .as(gov)
      .post('/staff', staffBody('government_verifier', 'maya.rai@gov.example.np', { authority }));
    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.data.staff).toMatchObject({
      role: 'government_verifier',
      email: 'maya.rai@gov.example.np',
      mustChangePassword: true,
      status: 'active',
      authority: { level: 'district', districtCodes: ['KAS'] },
    });
    const tempPassword = res.body.data.temporaryPassword as string;
    expect(tempPassword).toHaveLength(16);
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|\$2[aby]\$/);

    const stored = await UserModel.findOne({ email: 'maya.rai@gov.example.np' });
    expect(stored?.createdBy?.toString()).toBe(gov.id);
    expect(await GovernmentAuthorityModel.countDocuments({ user: stored!._id })).toBe(1);
    const audit = await AuditLogModel.findOne({ action: 'staff.create' }).lean();
    expect(audit?.summary).toBe('Created government_verifier account');
    expect(JSON.stringify(audit)).not.toContain(tempPassword);

    // The new person signs in with it, and must change it before doing anything else.
    const login = await h.api
      .post('/api/v1/auth/staff/login')
      .send({ email: 'maya.rai@gov.example.np', password: tempPassword });
    expect(login.status).toBe(200);
    expect(login.body.data.user.mustChangePassword).toBe(true);
    const blocked = await h.api
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${login.body.data.tokens.accessToken}`);
    expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
  });

  it('creates police staff with a profile at the right stations (Police Admin: own stations only)', async () => {
    const police = await h.signUp('police_admin');
    const own = await h.defaultStation();
    const other = await secondStation();

    const ok = await h.as(police).post(
      '/staff',
      staffBody('dispatcher', 'ram@police.example.np', {
        police: { stationIds: [String(own._id)], badgeNumber: 'NP-10234', rank: 'Inspector' },
      }),
    );
    expect(ok.status).toBe(201);
    expect(ok.body.data.staff.police).toMatchObject({
      stationIds: [String(own._id)],
      badgeNumber: 'NP-10234',
      dutyStatus: 'off_duty',
    });
    const profile = await PoliceOfficerModel.findOne({ badgeNumber: 'NP-10234' });
    expect(profile?.staffRole).toBe('dispatcher');

    const outside = await h.as(police).post(
      '/staff',
      staffBody('police_officer', 'x@police.example.np', {
        police: { stationIds: [String(other._id)], badgeNumber: 'NP-1' },
      }),
    );
    expect(outside.status).toBe(403);
    expect(outside.body.error.code).toBe('STATION_OUT_OF_SCOPE');
    const unknown = await h.as(police).post(
      '/staff',
      staffBody('police_officer', 'y@police.example.np', {
        police: { stationIds: ['0123456789abcdef01234567'], badgeNumber: 'NP-2' },
      }),
    );
    expect(unknown.status).toBe(400);
    expect(await UserModel.countDocuments({ email: 'x@police.example.np' })).toBe(0);
    expect(await UserModel.countDocuments({ email: 'y@police.example.np' })).toBe(0);
  });

  it('enforces separation of duties: nobody can grant a role they are not allowed to', async () => {
    const gov = await h.signUp('government_admin');
    const police = await h.signUp('police_admin');
    const own = await h.defaultStation();
    const policeProfile = { stationIds: [String(own._id)], badgeNumber: 'NP-77' };

    const cases: Array<[string, string, Record<string, unknown>, number, string?]> = [
      ['police_admin', 'police_admin', { police: policeProfile }, 403, 'ROLE_NOT_PROVISIONABLE'], // police admins cannot mint police admins
      ['police_admin', 'government_verifier', { authority }, 403, 'ROLE_NOT_PROVISIONABLE'],
      ['police_admin', 'government_admin', { authority }, 403, 'ROLE_NOT_PROVISIONABLE'],
      ['government_admin', 'dispatcher', { police: policeProfile }, 403, 'ROLE_NOT_PROVISIONABLE'], // field staff belong to police admins
      [
        'government_admin',
        'police_officer',
        { police: policeProfile },
        403,
        'ROLE_NOT_PROVISIONABLE',
      ],
    ];
    for (const [actorRole, role, extra, status, code] of cases) {
      const res = await h
        .as(actorRole === 'government_admin' ? gov : police)
        .post('/staff', staffBody(role, `${actorRole}.${role}@x.np`, extra));
      expect(res.status, `${actorRole} → ${role}`).toBe(status);
      if (code) expect(res.body.error.code).toBe(code);
    }
    // …and what is allowed:
    expect(
      (
        await h
          .as(gov)
          .post(
            '/staff',
            staffBody('police_admin', 'pa@police.example.np', { police: policeProfile }),
          )
      ).status,
    ).toBe(201);
    expect(
      (
        await h
          .as(gov)
          .post('/staff', staffBody('government_admin', 'ga@gov.example.np', { authority }))
      ).status,
    ).toBe(201);
  });

  it('never creates citizens, and validates the profile matches the role', async () => {
    const gov = await h.signUp('government_admin');
    expect((await h.as(gov).post('/staff', staffBody('citizen', 'c@x.np'))).status).toBe(400);
    expect(
      (await h.as(gov).post('/staff', staffBody('government_verifier', 'v@x.np'))).status,
    ).toBe(400); // authority missing
    expect(
      (
        await h.as(gov).post(
          '/staff',
          staffBody('government_verifier', 'v@x.np', {
            authority,
            police: { stationIds: ['0123456789abcdef01234567'], badgeNumber: 'x1' },
          }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await h.as(gov).post('/staff', {
          ...staffBody('government_verifier', 'v@x.np', { authority }),
          passwordHash: 'x',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await h.as(gov).post('/staff', {
          ...staffBody('government_verifier', 'v@x.np', { authority }),
          password: 'ChosenByAdmin1!',
        })
      ).status,
    ).toBe(400); // admins never choose passwords
  });

  it('rejects duplicate e-mails and badge numbers, leaving no half-created account', async () => {
    const police = await h.signUp('police_admin');
    const own = await h.defaultStation();
    const profile = (badge: string) => ({ stationIds: [String(own._id)], badgeNumber: badge });
    expect(
      (
        await h
          .as(police)
          .post(
            '/staff',
            staffBody('dispatcher', 'd1@police.example.np', { police: profile('NP-500') }),
          )
      ).status,
    ).toBe(201);
    expect(
      (
        await h
          .as(police)
          .post(
            '/staff',
            staffBody('dispatcher', 'D1@police.example.np', { police: profile('NP-501') }),
          )
      ).status,
    ).toBe(409);
    const badge = await h
      .as(police)
      .post(
        '/staff',
        staffBody('dispatcher', 'd2@police.example.np', { police: profile('np-500') }),
      );
    expect(badge.status).toBe(409);
    expect(await UserModel.countDocuments({ email: 'd2@police.example.np' })).toBe(0); // rolled back
  });
});

describe('staff management', () => {
  it('scopes the list to what each admin may manage', async () => {
    const gov = await h.signUp('government_admin');
    const police = await h.signUp('police_admin');
    const other = await secondStation();
    await h.signUp('government_verifier');
    await h.signUp('dispatcher');
    await h.signUp('police_officer');
    const foreign = await h.signUp('dispatcher', { stationIds: [other._id] });

    const govView = (await h.as(gov).get('/staff?limit=100')).body.data.map(
      (s: { role: string }) => s.role,
    );
    expect(new Set(govView)).toEqual(
      new Set(['government_admin', 'government_verifier', 'police_admin']),
    );
    const policeView = (await h.as(police).get('/staff?limit=100')).body.data;
    expect(new Set(policeView.map((s: { role: string }) => s.role))).toEqual(
      new Set(['dispatcher', 'police_officer']),
    );
    expect(policeView.map((s: { id: string }) => s.id)).not.toContain(foreign.id);
    expect((await h.as(police).get('/staff?role=government_verifier')).body.data).toEqual([]);
  });

  it('disabling signs the person out immediately and stops them logging in', async () => {
    const police = await h.signUp('police_admin');
    const dispatcher = await h.signUp('dispatcher');
    expect((await h.as(dispatcher).get('/me')).status).toBe(200);

    const res = await h.as(police).patch(`/staff/${dispatcher.id}/status`, {
      status: 'disabled',
      reason: 'Left the department',
    });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('disabled');
    expect((await h.as(dispatcher).get('/me')).status).toBe(401); // existing access token is dead
    expect(
      (await h.api.post('/api/v1/auth/refresh').send({ refreshToken: dispatcher.refreshToken }))
        .status,
    ).toBe(401);
    expect(
      (
        await h.api
          .post('/api/v1/auth/staff/login')
          .send({ email: dispatcher.identifier, password: dispatcher.password })
      ).status,
    ).toBe(401);
    expect(await SessionModel.countDocuments({ user: dispatcher._id, revokedAt: null })).toBe(0);
    expect(await AuditLogModel.countDocuments({ action: 'staff.disable' })).toBe(1);

    expect(
      (
        await h.as(police).patch(`/staff/${dispatcher.id}/status`, {
          status: 'disabled',
          reason: 'Again, for good measure',
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await h.as(police).patch(`/staff/${dispatcher.id}/status`, {
          status: 'active',
          reason: 'Returned from leave',
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await h.api
          .post('/api/v1/auth/staff/login')
          .send({ email: dispatcher.identifier, password: dispatcher.password })
      ).status,
    ).toBe(200);
  });

  it('hides accounts outside the admin’s reach behind a 404, and never lets admins manage themselves', async () => {
    const police = await h.signUp('police_admin');
    const gov = await h.signUp('government_admin');
    const verifier = await h.signUp('government_verifier');
    const other = await secondStation();
    const foreign = await h.signUp('dispatcher', { stationIds: [other._id] });
    const body = { status: 'disabled', reason: 'Testing the boundary' };

    expect((await h.as(police).patch(`/staff/${verifier.id}/status`, body)).status).toBe(404); // other organisation
    expect((await h.as(police).patch(`/staff/${foreign.id}/status`, body)).status).toBe(404); // other station
    expect((await h.as(gov).patch(`/staff/${foreign.id}/status`, body)).status).toBe(404); // government admins do not run police field staff
    expect((await h.as(police).patch(`/staff/${police.id}/status`, body)).status).toBe(404); // self
    expect((await h.as(police).patch(`/staff/${gov.id}/status`, body)).status).toBe(404);
    expect((await UserModel.findById(foreign._id))?.status).toBe('active');
    expect((await h.as(police).post(`/staff/${verifier.id}/reset-password`)).status).toBe(404);
  });

  it('resets a password: new one-time password, old one dead, sessions revoked, change forced', async () => {
    const gov = await h.signUp('government_admin');
    const verifier = await h.signUp('government_verifier');
    const res = await h.as(gov).post(`/staff/${verifier.id}/reset-password`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const fresh = res.body.data.temporaryPassword as string;

    expect((await h.as(verifier).get('/me')).status).toBe(401);
    expect(
      (
        await h.api
          .post('/api/v1/auth/staff/login')
          .send({ email: verifier.identifier, password: verifier.password })
      ).status,
    ).toBe(401);
    const login = await h.api
      .post('/api/v1/auth/staff/login')
      .send({ email: verifier.identifier, password: fresh });
    expect(login.status).toBe(200);
    expect(login.body.data.user.mustChangePassword).toBe(true);
    const entry = await AuditLogModel.findOne({ action: 'staff.reset_password' }).lean();
    expect(JSON.stringify(entry)).not.toContain(fresh);
  });
});

describe('root administrator bootstrap (CLI service, no HTTP route)', () => {
  it('creates the first government admin with a one-time password and refuses a second', async () => {
    const input = {
      email: 'Root@Gov.Example.np',
      displayName: 'Root Admin',
      authorityName: 'National Authority',
      designation: 'Chief Administrator',
    };
    const result = await createRootAdmin(h.ctx, input);
    expect(result.temporaryPassword).toHaveLength(16);

    const user = await UserModel.findById(result.id).select('+passwordHash');
    expect(user).toMatchObject({
      role: 'government_admin',
      email: 'root@gov.example.np',
      mustChangePassword: true,
    });
    expect(user?.passwordHash).not.toContain(result.temporaryPassword);
    expect(await GovernmentAuthorityModel.countDocuments({ user: user!._id })).toBe(1);
    expect(await AuditLogModel.countDocuments({ action: 'staff.create_root' })).toBe(1);

    await expect(
      createRootAdmin(h.ctx, { ...input, email: 'second@gov.example.np' }),
    ).rejects.toMatchObject({ code: 'ROOT_ADMIN_EXISTS' });
    await expect(
      createRootAdmin(h.ctx, { ...input, email: 'second@gov.example.np', force: true }),
    ).resolves.toBeDefined();

    const login = await h.api
      .post('/api/v1/auth/staff/login')
      .send({ email: 'root@gov.example.np', password: result.temporaryPassword });
    expect(login.status).toBe(200);
    expect(login.body.data.user.mustChangePassword).toBe(true);
  });

  it('has no HTTP route that could create it', () => {
    const creators = h.registry.routes.filter((r) =>
      /root|bootstrap|setup|init/i.test(r.path + r.operationId),
    );
    expect(creators).toEqual([]);
  });
});

describe('GET /audit-logs', () => {
  it('shows each organisation only its own entries and records that the log was read', async () => {
    const gov = await h.signUp('government_admin');
    const police = await h.signUp('police_admin');
    const own = await h.defaultStation();
    await h
      .as(gov)
      .post('/staff', staffBody('government_verifier', 'v1@gov.example.np', { authority }));
    await h.as(police).post(
      '/staff',
      staffBody('dispatcher', 'd1@police.example.np', {
        police: { stationIds: [String(own._id)], badgeNumber: 'NP-900' },
      }),
    );

    const govLog = (await h.as(gov).get('/audit-logs?limit=100')).body.data as Array<{
      action: string;
      actor?: { role: string };
    }>;
    const policeLog = (await h.as(police).get('/audit-logs?limit=100')).body.data as Array<{
      action: string;
      actor?: { role: string };
    }>;
    expect(
      govLog.every(
        (e) =>
          !e.actor ||
          ['government_admin', 'government_verifier', 'police_admin'].includes(e.actor.role),
      ),
    ).toBe(true);
    expect(
      govLog.some((e) => e.action === 'staff.create' && e.actor?.role === 'government_admin'),
    ).toBe(true);
    expect(
      policeLog.every(
        (e) => e.actor && ['police_admin', 'dispatcher', 'police_officer'].includes(e.actor.role),
      ),
    ).toBe(true);
    expect(
      policeLog.some((e) => e.action === 'staff.create' && e.actor?.role === 'police_admin'),
    ).toBe(true);
    expect(policeLog.some((e) => e.actor?.role === 'government_admin')).toBe(false);
    expect(await AuditLogModel.countDocuments({ action: 'audit.view' })).toBe(2);
  });

  it('filters by action, domain and time, and supports pagination', async () => {
    const gov = await h.signUp('government_admin');
    for (let i = 0; i < 3; i++)
      await h
        .as(gov)
        .post('/staff', staffBody('government_verifier', `v${i}@gov.example.np`, { authority }));
    const exact = await h.as(gov).get('/audit-logs?action=staff.create');
    expect(exact.body.data.length).toBe(3);
    const domain = await h.as(gov).get('/audit-logs?action=staff');
    expect(domain.body.data.every((e: { action: string }) => e.action.startsWith('staff.'))).toBe(
      true,
    );
    const page = await h.as(gov).get('/audit-logs?action=staff.create&limit=2');
    expect(page.body.meta).toMatchObject({ count: 2, hasMore: true });
    expect(
      (
        await h
          .as(gov)
          .get(`/audit-logs?action=staff.create&limit=2&cursor=${page.body.meta.nextCursor}`)
      ).body.data,
    ).toHaveLength(1);
    expect(
      (await h.as(gov).get('/audit-logs?from=2999-01-01T00:00:00Z&action=staff.create')).body.data,
    ).toEqual([]);
    expect((await h.as(gov).get('/audit-logs?action=Staff!!')).status).toBe(400);
  });

  it('is closed to everyone but the two admin roles, and entries contain no personal data', async () => {
    const gov = await h.signUp('government_admin');
    const citizen = await h.signUp('citizen');
    const dispatcher = await h.signUp('dispatcher');
    expect((await h.as(citizen).get('/audit-logs')).status).toBe(403);
    expect((await h.as(dispatcher).get('/audit-logs')).status).toBe(403);
    const log = JSON.stringify((await h.as(gov).get('/audit-logs')).body);
    expect(log).not.toMatch(/passwordHash|temporaryPassword|userAgent/);
  });
});
