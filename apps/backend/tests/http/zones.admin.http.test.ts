import { describe, expect, it } from 'vitest';
import { AuditLogModel } from '../../src/modules/audit/auditLog.model.js';
import { AffectedAreaModel } from '../../src/modules/zones/affectedArea.model.js';
import { createHarness } from '../helpers/harness.js';
import { approvedZone, inHours, polygon } from '../helpers/govFlows.js';
import { useTestDatabase } from '../helpers/testDatabase.js';

useTestDatabase();
const h = createHarness();
const body = (extra: Record<string, unknown> = {}) => ({
  title: 'Bagmati flood zone',
  hazardType: 'flood',
  severity: 'high',
  geometry: polygon(),
  ...extra,
});

describe('drafting a hazard zone', () => {
  it('lets a verifier draw a draft; it is private, measured server-side, and audited', async () => {
    const verifier = await h.signUp('government_verifier');
    const res = await h
      .as(verifier)
      .post('/gov/zones', body({ areaKm2: 999_999, status: 'approved' }));
    expect(res.status).toBe(400); // clients cannot set computed or workflow fields

    const ok = await h.as(verifier).post('/gov/zones', body());
    expect(ok.status).toBe(201);
    expect(ok.body.data).toMatchObject({
      status: 'draft',
      effectiveStatus: 'draft',
      version: 1,
      draftedBy: { id: verifier.id, role: 'government_verifier' },
    });
    expect(ok.body.data.areaKm2).toBeGreaterThan(17);
    expect(ok.body.data.areaKm2).toBeLessThan(18);
    expect((await h.api.get('/api/v1/zones/active')).body.data).toEqual([]); // drafts are invisible to the public
    expect(await AuditLogModel.countDocuments({ action: 'zone.create_draft' })).toBe(1);
  });

  it('explains every geometry problem and refuses report-style shortcuts', async () => {
    const verifier = await h.signUp('government_verifier');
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
    const bad = await h.as(verifier).post('/gov/zones', body({ geometry: bowTie }));
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body.error.details)).toContain('self-intersection');
    expect(
      (await h.as(verifier).post('/gov/zones', body({ geometry: polygon(77.2, 28.6) }))).status,
    ).toBe(400); // outside Nepal
    expect(
      (
        await h
          .as(verifier)
          .post('/gov/zones', body({ geometry: { type: 'Point', coordinates: [85.3, 27.7] } }))
      ).status,
    ).toBe(400);
    expect((await h.as(verifier).post('/gov/zones', body({ radiusMeters: 5000 }))).status).toBe(
      400,
    ); // no radius/buffer zones
    expect(
      (
        await h
          .as(verifier)
          .post('/gov/zones', body({ evidenceReportIds: ['0123456789abcdef01234567'] }))
      ).status,
    ).toBe(400); // unknown evidence
    expect(await AffectedAreaModel.countDocuments()).toBe(0);
  });

  it('lets only the drafter or a Government Admin edit or discard a draft', async () => {
    const mine = await h.signUp('government_verifier');
    const other = await h.signUp('government_verifier');
    const admin = await h.signUp('government_admin');
    const id = (await h.as(mine).post('/gov/zones', body())).body.data.id as string;

    expect((await h.as(other).patch(`/gov/zones/${id}`, { title: 'Hijacked title' })).status).toBe(
      403,
    );
    const edited = await h
      .as(mine)
      .patch(`/gov/zones/${id}`, { title: 'Renamed zone', geometry: polygon(85.33, 27.71) });
    expect(edited.status).toBe(200);
    expect(edited.body.data.title).toBe('Renamed zone');
    expect(
      (await h.as(admin).patch(`/gov/zones/${id}`, { severity: 'severe' })).body.data.severity,
    ).toBe('severe');
    expect((await h.as(other).delete(`/gov/zones/${id}`)).status).toBe(403);
    expect((await h.as(mine).delete(`/gov/zones/${id}`)).status).toBe(200);
    expect(await AffectedAreaModel.countDocuments()).toBe(0);
  });
});

describe('approval — four-eyes', () => {
  it('walks draft → submit → approve and publishes the zone to the public map', async () => {
    const verifier = await h.signUp('government_verifier');
    const admin = await h.signUp('government_admin');
    const id = (await h.as(verifier).post('/gov/zones', body())).body.data.id as string;

    expect((await h.as(admin).post(`/gov/zones/${id}/approve`, {})).status).toBe(409); // not submitted yet
    expect((await h.as(verifier).post(`/gov/zones/${id}/submit`, {})).status).toBe(400); // validUntil is mandatory
    expect(
      (await h.as(verifier).post(`/gov/zones/${id}/submit`, { validUntil: '2020-01-01T00:00:00Z' }))
        .status,
    ).toBe(400);
    const submitted = await h
      .as(verifier)
      .post(`/gov/zones/${id}/submit`, { validUntil: inHours(48) });
    expect(submitted.body.data).toMatchObject({ status: 'pending_approval' });
    expect((await h.api.get('/api/v1/zones/active')).body.data).toEqual([]); // still not public
    expect(
      (await h.as(verifier).patch(`/gov/zones/${id}`, { title: 'Sneaky edit after submit' }))
        .status,
    ).toBe(409);

    const approved = await h
      .as(admin)
      .post(`/gov/zones/${id}/approve`, { note: 'Boundary checked.' });
    expect(approved.status).toBe(200);
    expect(approved.body.data).toMatchObject({ status: 'approved', approvedBy: { id: admin.id } });
    const publicZones = (await h.api.get('/api/v1/zones/active')).body.data as Array<{
      id: string;
    }>;
    expect(publicZones.map((z) => z.id)).toEqual([id]);
    expect(JSON.stringify(publicZones)).not.toMatch(/draftedBy|approvedBy/); // staff identities stay internal
    for (const action of ['zone.submit', 'zone.approve'])
      expect(await AuditLogModel.countDocuments({ action })).toBe(1);
  });

  it('refuses self-approval: the drafter can never approve, even as a Government Admin', async () => {
    const admin = await h.signUp('government_admin');
    const id = (await h.as(admin).post('/gov/zones', body())).body.data.id as string;
    await h.as(admin).post(`/gov/zones/${id}/submit`, { validUntil: inHours(24) });
    const refused = await h.as(admin).post(`/gov/zones/${id}/approve`, {});
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('SEPARATION_OF_DUTIES');
    expect((await AffectedAreaModel.findById(id))?.status).toBe('pending_approval');

    const second = await h.signUp('government_admin');
    expect((await h.as(second).post(`/gov/zones/${id}/approve`, {})).status).toBe(200);
  });

  it('keeps approval away from verifiers, police and citizens', async () => {
    const verifier = await h.signUp('government_verifier');
    const id = (await h.as(verifier).post('/gov/zones', body())).body.data.id as string;
    await h.as(verifier).post(`/gov/zones/${id}/submit`, { validUntil: inHours(24) });
    for (const role of ['government_verifier', 'police_admin', 'dispatcher', 'citizen'] as const) {
      const user = await h.signUp(role);
      for (const action of ['approve', 'return', 'lift']) {
        expect(
          (
            await h
              .as(user)
              .post(`/gov/zones/${id}/${action}`, { comment: 'No way', reason: 'No way' })
          ).status,
          `${role} ${action}`,
        ).toBe(403);
      }
    }
    expect((await AffectedAreaModel.findById(id))?.status).toBe('pending_approval');
  });

  it('returns a zone with a comment, lets the drafter fix and resubmit it', async () => {
    const verifier = await h.signUp('government_verifier');
    const admin = await h.signUp('government_admin');
    const id = (await h.as(verifier).post('/gov/zones', body())).body.data.id as string;
    await h.as(verifier).post(`/gov/zones/${id}/submit`, { validUntil: inHours(24) });
    expect((await h.as(admin).post(`/gov/zones/${id}/return`, { comment: 'no' })).status).toBe(400);
    const back = await h
      .as(admin)
      .post(`/gov/zones/${id}/return`, {
        comment: 'The boundary cuts through the river; extend 500 m east.',
      });
    expect(back.body.data).toMatchObject({
      status: 'draft',
      returnComment: 'The boundary cuts through the river; extend 500 m east.',
    });
    await h.as(verifier).patch(`/gov/zones/${id}`, { geometry: polygon(85.325, 27.7) });
    expect(
      (await h.as(verifier).post(`/gov/zones/${id}/submit`, { validUntil: inHours(24) })).status,
    ).toBe(200);
    expect((await h.as(admin).post(`/gov/zones/${id}/approve`, {})).status).toBe(200);
  });
});

describe('amending and lifting', () => {
  it('amends an approved zone into a new version that supersedes it only when approved', async () => {
    const verifier = await h.signUp('government_verifier');
    const admin = await h.signUp('government_admin');
    const second = await h.signUp('government_admin');
    const v1 = await approvedZone(h, verifier, admin);

    const amended = await h.as(verifier).post(`/gov/zones/${v1}/amend`);
    expect(amended.status).toBe(201);
    expect(amended.body.data).toMatchObject({ status: 'draft', version: 2, supersedes: v1 });
    const v2 = amended.body.data.id as string;
    expect((await h.as(verifier).post(`/gov/zones/${v1}/amend`)).body.error.code).toBe(
      'AMENDMENT_IN_PROGRESS',
    );
    expect(
      (await h.api.get('/api/v1/zones/active')).body.data.map((z: { id: string }) => z.id),
    ).toEqual([v1]); // v1 stays live meanwhile

    await h.as(verifier).patch(`/gov/zones/${v2}`, { geometry: polygon(85.32, 27.7, 0.03) });
    await h.as(verifier).post(`/gov/zones/${v2}/submit`, { validUntil: inHours(48) });
    expect((await h.as(second).post(`/gov/zones/${v2}/approve`, {})).status).toBe(200);
    expect(
      (await h.api.get('/api/v1/zones/active')).body.data.map((z: { id: string }) => z.id),
    ).toEqual([v2]);
    expect((await AffectedAreaModel.findById(v1))?.status).toBe('superseded');
    expect((await h.as(admin).post(`/gov/zones/${v1}/amend`)).body.error.code).toBe(
      'ZONE_NOT_APPROVED',
    );
  });

  it('lifts a zone with a reason, taking it off the public map; refuses non-approved zones', async () => {
    const verifier = await h.signUp('government_verifier');
    const admin = await h.signUp('government_admin');
    const id = await approvedZone(h, verifier, admin);
    expect((await h.as(admin).post(`/gov/zones/${id}/lift`, { reason: 'no' })).status).toBe(400);
    const lifted = await h
      .as(admin)
      .post(`/gov/zones/${id}/lift`, { reason: 'Water levels have receded.' });
    expect(lifted.body.data).toMatchObject({
      status: 'lifted',
      liftReason: 'Water levels have receded.',
    });
    expect((await h.api.get('/api/v1/zones/active')).body.data).toEqual([]);
    expect(
      (await h.as(admin).post(`/gov/zones/${id}/lift`, { reason: 'Lifting twice please' })).body
        .error.code,
    ).toBe('ZONE_NOT_APPROVED');
  });

  it('shows an approved zone whose validity ended as expired', async () => {
    const verifier = await h.signUp('government_verifier');
    const admin = await h.signUp('government_admin');
    const id = await approvedZone(h, verifier, admin);
    await AffectedAreaModel.collection.updateOne(
      { _id: (await AffectedAreaModel.findById(id))!._id },
      { $set: { validUntil: new Date(Date.now() - 1000) } },
    );
    expect((await h.as(admin).get(`/gov/zones/${id}`)).body.data).toMatchObject({
      status: 'approved',
      effectiveStatus: 'expired',
    });
    expect((await h.api.get('/api/v1/zones/active')).body.data).toEqual([]);
    expect((await h.as(admin).get('/gov/zones?status=active')).body.data).toEqual([]);
  });
});

describe('listing', () => {
  it('filters by status, omits polygons unless asked, and is closed to non-government roles', async () => {
    const verifier = await h.signUp('government_verifier');
    const admin = await h.signUp('government_admin');
    await approvedZone(h, verifier, admin, { title: 'Approved one', hazardType: 'flood' });
    await h
      .as(verifier)
      .post('/gov/zones', body({ title: 'Just a draft', hazardType: 'landslide' }));

    const all = (await h.as(admin).get('/gov/zones')).body.data as Array<{
      title: string;
      geometry?: unknown;
    }>;
    expect(all.map((z) => z.title).sort()).toEqual(['Approved one', 'Just a draft']);
    expect(all.every((z) => z.geometry === undefined)).toBe(true);
    expect(
      (await h.as(admin).get('/gov/zones?includeGeometry=true')).body.data.every(
        (z: { geometry?: unknown }) => z.geometry,
      ),
    ).toBe(true);
    expect((await h.as(admin).get('/gov/zones?status=draft')).body.data).toHaveLength(1);
    expect((await h.as(admin).get('/gov/zones?hazardType=landslide')).body.data[0].title).toBe(
      'Just a draft',
    );
    expect((await h.as(admin).get('/gov/zones?status=nonsense')).status).toBe(400);
    for (const role of ['dispatcher', 'citizen'] as const)
      expect((await h.as(await h.signUp(role)).get('/gov/zones')).status).toBe(403);
  });
});
