import { pino } from 'pino';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { AffectedAreaModel } from '../../src/modules/zones/affectedArea.model.js';
import { createApprovedArea, createStaff, square, testConfig } from '../helpers/factories.js';
import { useTestDatabase } from '../helpers/testDatabase.js';

useTestDatabase();

const app = createApp({
  config: testConfig(),
  logger: pino({ level: 'silent' }),
  checkDatabase: async () => true,
});
const list = (query: Record<string, string | number> = {}) =>
  request(app).get('/api/v1/zones/active').query(query);

describe('GET /api/v1/zones/active', () => {
  beforeEach(async () => {
    // Visible: two approved & current zones.
    await createApprovedArea({
      title: 'Kathmandu flood',
      hazardType: 'flood',
      severity: 'high',
      geometry: square(85.32, 27.7, 0.02),
    });
    await createApprovedArea({
      title: 'Pokhara landslide',
      hazardType: 'landslide',
      severity: 'severe',
      geometry: square(83.98, 28.21, 0.02),
    });
    // Invisible: a draft, an approved-but-expired zone, and one not yet valid.
    const drafter = await createStaff('government_verifier');
    await AffectedAreaModel.create({
      title: 'Draft zone',
      hazardType: 'flood',
      severity: 'low',
      geometry: square(85.32, 27.7, 0.01),
      draftedBy: drafter._id,
    });
    await createApprovedArea({
      title: 'Expired',
      validFrom: new Date(Date.now() - 7200_000),
      validUntil: new Date(Date.now() - 3600_000),
    });
    await createApprovedArea({
      title: 'Future',
      validFrom: new Date(Date.now() + 3600_000),
      validUntil: new Date(Date.now() + 7200_000),
    });
  });

  it('lists only approved zones inside their validity window', async () => {
    const res = await list();
    expect(res.status).toBe(200);
    expect(res.body.data.map((zone: { title: string }) => zone.title).sort()).toEqual([
      'Kathmandu flood',
      'Pokhara landslide',
    ]);
  });

  it('exposes the public projection only (no staff identities, evidence or comments)', async () => {
    const res = await list();
    const zone = res.body.data[0];
    expect(Object.keys(zone).sort()).toEqual(
      [
        'approvedAt',
        'areaKm2',
        'geometry',
        'hazardType',
        'id',
        'lineage',
        'severity',
        'title',
        'validFrom',
        'validUntil',
        'version',
      ].sort(),
    );
    expect(JSON.stringify(res.body)).not.toMatch(
      /draftedBy|approvedBy|evidenceReports|returnComment/,
    );
  });

  it('filters by hazard type and severity', async () => {
    expect(
      (await list({ hazardType: 'landslide' })).body.data.map((z: { title: string }) => z.title),
    ).toEqual(['Pokhara landslide']);
    expect(
      (await list({ severity: 'high' })).body.data.map((z: { title: string }) => z.title),
    ).toEqual(['Kathmandu flood']);
  });

  it('answers "am I inside a danger zone?" for a point', async () => {
    const inside = await list({ lng: 85.321, lat: 27.701 });
    expect(inside.body.data.map((z: { title: string }) => z.title)).toEqual(['Kathmandu flood']);
    const outside = await list({ lng: 85.5, lat: 27.9 });
    expect(outside.body.data).toEqual([]);
  });

  it('sorts and paginates with a stable cursor and optional total', async () => {
    const first = await list({ sortBy: 'areaKm2', order: 'asc', limit: 1, withTotal: 'true' });
    expect(first.body.meta).toMatchObject({
      count: 1,
      hasMore: true,
      total: 2,
      sortBy: 'areaKm2',
      order: 'asc',
    });
    const second = await list({
      sortBy: 'areaKm2',
      order: 'asc',
      limit: 1,
      cursor: first.body.meta.nextCursor,
    });
    expect(second.body.meta).toMatchObject({ count: 1, hasMore: false, nextCursor: null });
    expect(second.body.data[0].id).not.toBe(first.body.data[0].id);
    expect(first.body.data[0].areaKm2).toBeLessThanOrEqual(second.body.data[0].areaKm2);
  });

  it('rejects invalid query input with field-level details', async () => {
    const res = await list({ limit: 500, sortBy: 'draftedBy', hazardType: 'tsunami', lng: 85 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    const paths = res.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(expect.arrayContaining(['limit', 'sortBy', 'hazardType']));
  });

  it('rejects unknown query parameters and cursors from a different sort', async () => {
    expect((await list({ status: 'draft' })).status).toBe(400);
    const first = await list({ limit: 1 });
    const mismatched = await list({
      limit: 1,
      sortBy: 'validUntil',
      cursor: first.body.meta.nextCursor,
    });
    expect(mismatched.status).toBe(400);
  });

  it('neutralises operator-injection attempts in query strings', async () => {
    const res = await request(app).get('/api/v1/zones/active?hazardType[$ne]=flood');
    expect(res.status).toBe(400);
  });
});

describe('GET /api/v1/zones/active/:id', () => {
  it('returns an active zone', async () => {
    const { area } = await createApprovedArea({ title: 'Kathmandu flood' });
    const res = await request(app).get(`/api/v1/zones/active/${String(area._id)}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: String(area._id), title: 'Kathmandu flood' });
  });

  it('answers 404 for drafts (indistinguishable from missing) and 400 for malformed ids', async () => {
    const drafter = await createStaff('government_verifier');
    const draft = await AffectedAreaModel.create({
      title: 'Secret draft',
      hazardType: 'flood',
      severity: 'low',
      geometry: square(),
      draftedBy: drafter._id,
    });
    const res = await request(app).get(`/api/v1/zones/active/${String(draft._id)}`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('ZONE_NOT_FOUND');
    expect((await request(app).get('/api/v1/zones/active/not-an-id')).status).toBe(400);
  });
});
