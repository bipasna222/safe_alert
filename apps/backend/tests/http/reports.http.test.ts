import { describe, expect, it } from 'vitest';
import { AffectedAreaModel } from '../../src/modules/zones/affectedArea.model.js';
import { DisasterReportModel } from '../../src/modules/reports/disasterReport.model.js';
import { PoliceCaseModel } from '../../src/modules/police/policeCase.model.js';
import { PoliceStationModel } from '../../src/modules/police/policeStation.model.js';
import { createHarness } from '../helpers/harness.js';
import { square } from '../helpers/factories.js';
import { useTestDatabase } from '../helpers/testDatabase.js';

useTestDatabase();
const h = createHarness();

const location = {
  longitude: 85.324,
  latitude: 27.7172,
  accuracyMeters: 12,
  source: 'gps',
  address: 'Near Bagbazar bus stop',
};
const disaster = (overrides: Record<string, unknown> = {}) => ({
  category: 'landslide',
  description: 'Landslide blocked the road near the school.',
  location,
  ...overrides,
});
const police = (overrides: Record<string, unknown> = {}) => ({
  category: 'theft',
  description: 'Motorbike stolen outside the market.',
  location,
  ...overrides,
});

describe('POST /reports/disaster', () => {
  it('records the reported POINT and returns the citizen’s own view', async () => {
    const citizen = await h.signUp('citizen');
    const res = await h.as(citizen).post('/reports/disaster', disaster({ selfSeverity: 'high' }));
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      kind: 'disaster',
      category: 'landslide',
      status: 'received',
      canCancel: true,
      canRespond: false,
      selfSeverity: 'high',
      incidentLocation: { type: 'Point', coordinates: [85.324, 27.7172] },
      accuracyMeters: 12,
      locationSource: 'gps',
    });
    const stored = await DisasterReportModel.findById(res.body.data.id).lean();
    expect(stored?.reporter.toString()).toBe(citizen.id);
    expect(stored?.reporterPseudonym).toMatch(/^Citizen-/);
  });

  it('GEOGRAPHIC RULE: a report can never carry or create an area, radius or polygon', async () => {
    const citizen = await h.signUp('citizen');
    for (const extra of [
      { affectedArea: square() },
      { geometry: square() },
      { polygon: square().coordinates },
      { radiusMeters: 5000 },
      { radius: 5000 },
      { zone: 'x' },
      { buffer: 1000 },
      { alertAudience: 'everyone' },
    ]) {
      const res = await h.as(citizen).post('/reports/disaster', disaster(extra));
      expect(res.status, JSON.stringify(extra)).toBe(400);
    }
    expect(await DisasterReportModel.countDocuments()).toBe(0);

    const ok = await h.as(citizen).post('/reports/disaster', disaster());
    expect(ok.status).toBe(201);
    expect(await AffectedAreaModel.countDocuments()).toBe(0); // reporting creates no area
  });

  it('rejects impossible or swapped coordinates and bad media', async () => {
    const citizen = await h.signUp('citizen');
    const post = (body: object) => h.as(citizen).post('/reports/disaster', body);
    expect(
      (await post(disaster({ location: { longitude: 27.7172, latitude: 85.324 } }))).status,
    ).toBe(400); // lat/lng swapped
    expect((await post(disaster({ location: { longitude: 0, latitude: 0 } }))).status).toBe(400);
    expect((await post(disaster({ location: { longitude: 77.2, latitude: 28.6 } }))).status).toBe(
      400,
    ); // Delhi
    expect((await post(disaster({ location: { longitude: 85.3 } }))).status).toBe(400);
    expect((await post(disaster({ location: { ...location, accuracyMeters: -5 } }))).status).toBe(
      400,
    );
    expect((await post(disaster({ category: 'tsunami' }))).status).toBe(400);
    expect((await post(disaster({ description: 'no' }))).status).toBe(400);
    expect(
      (
        await post(
          disaster({
            media: [{ kind: 'image', publicId: 'x', secureUrl: 'https://evil.example/x.jpg' }],
          }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await post(
          disaster({
            media: Array.from({ length: 11 }, (_, i) => ({
              kind: 'image',
              publicId: `p${i}`,
              secureUrl: `https://res.cloudinary.com/demo/${i}.jpg`,
            })),
          }),
        )
      ).status,
    ).toBe(400);
  });

  it('is idempotent: a retry with the same key returns the original instead of a duplicate', async () => {
    const citizen = await h.signUp('citizen');
    const key = 'c1a7f0de-2b53-4f43-9c1e-5f0d3a7b9e21';
    const first = await h.api
      .post('/api/v1/reports/disaster')
      .set('Authorization', citizen.bearer)
      .set('Idempotency-Key', key)
      .send(disaster());
    const retry = await h.api
      .post('/api/v1/reports/disaster')
      .set('Authorization', citizen.bearer)
      .set('Idempotency-Key', key)
      .send(disaster());
    expect(first.status).toBe(201);
    expect(retry.status).toBe(200);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(retry.body.data.id).toBe(first.body.data.id);
    expect(await DisasterReportModel.countDocuments()).toBe(1);

    const other = await h.signUp('citizen'); // keys are per citizen
    const theirs = await h.api
      .post('/api/v1/reports/disaster')
      .set('Authorization', other.bearer)
      .set('Idempotency-Key', key)
      .send(disaster());
    expect(theirs.status).toBe(201);
    const bad = await h.api
      .post('/api/v1/reports/disaster')
      .set('Authorization', citizen.bearer)
      .set('Idempotency-Key', 'short')
      .send(disaster());
    expect(bad.status).toBe(400);
  });

  it('rate limits report creation per user, but never throttles SOS as hard', async () => {
    const limited = createHarness({ rateLimit: { reportMax: 2 } });
    const station = await limited.defaultStation();
    expect(station).toBeDefined();
    const a = await limited.signUp('citizen');
    const b = await limited.signUp('citizen');
    expect((await limited.as(a).post('/reports/disaster', disaster())).status).toBe(201);
    expect((await limited.as(a).post('/reports/disaster', disaster())).status).toBe(201);
    const blocked = await limited.as(a).post('/reports/disaster', disaster());
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect((await limited.as(b).post('/reports/disaster', disaster())).status).toBe(201); // another user is unaffected
    for (let i = 0; i < 6; i++)
      expect((await limited.as(a).post('/sos', { location })).status).toBe(201); // SOS bucket is 3× larger
  });
});

describe('my disaster reports', () => {
  it('lists only my reports, filters, paginates and hides everyone else’s', async () => {
    const me = await h.signUp('citizen');
    const other = await h.signUp('citizen');
    for (const category of ['landslide', 'flood', 'fire'])
      await h.as(me).post('/reports/disaster', disaster({ category }));
    const theirs = await h
      .as(other)
      .post('/reports/disaster', disaster({ description: 'Somebody else’s report.' }));

    const all = await h.as(me).get('/reports/disaster/mine');
    expect(all.body.data).toHaveLength(3);
    expect(all.body.data.map((r: { id: string }) => r.id)).not.toContain(theirs.body.data.id);
    expect((await h.as(me).get('/reports/disaster/mine?category=flood')).body.data).toHaveLength(1);
    expect((await h.as(me).get('/reports/disaster/mine?status=verified')).body.data).toHaveLength(
      0,
    );
    expect((await h.as(me).get('/reports/disaster/mine?status=received')).body.data).toHaveLength(
      3,
    );

    const page = await h.as(me).get('/reports/disaster/mine?limit=2');
    expect(page.body.meta).toMatchObject({ count: 2, hasMore: true });
    const next = await h
      .as(me)
      .get(`/reports/disaster/mine?limit=2&cursor=${page.body.meta.nextCursor}`);
    expect(next.body.data).toHaveLength(1);
    expect(
      new Set([...page.body.data, ...next.body.data].map((r: { id: string }) => r.id)).size,
    ).toBe(3);
  });

  it('returns 404 — not 403 — for another citizen’s report, on read, cancel and respond', async () => {
    const me = await h.signUp('citizen');
    const other = await h.signUp('citizen');
    const theirs = (await h.as(other).post('/reports/disaster', disaster())).body.data.id as string;
    expect((await h.as(me).get(`/reports/disaster/${theirs}`)).status).toBe(404);
    expect((await h.as(me).post(`/reports/disaster/${theirs}/cancel`)).status).toBe(404);
    expect(
      (await h.as(me).post(`/reports/disaster/${theirs}/respond`, { message: 'hello there' }))
        .status,
    ).toBe(404);
    expect((await h.as(me).get('/reports/disaster/not-an-id')).status).toBe(400);
  });

  it('shows a citizen-facing timeline and nothing internal', async () => {
    const citizen = await h.signUp('citizen');
    const verifier = await h.signUp('government_verifier');
    const created = (await h.as(citizen).post('/reports/disaster', disaster())).body.data
      .id as string;
    await h.as(verifier).post(`/gov/reports/${created}/start-review`);
    await h
      .as(verifier)
      .post(`/gov/reports/${created}/verify`, { note: 'INTERNAL: matches district office report' });

    const detail = (await h.as(citizen).get(`/reports/disaster/${created}`)).body.data;
    expect(detail.status).toBe('verified');
    expect(detail.timeline.map((t: { message: string }) => t.message)).toEqual([
      'Your report was received.',
      'An official has started reviewing your report.',
      'Your report was verified by an official.',
    ]);
    expect(JSON.stringify(detail)).not.toMatch(/INTERNAL|reviewedBy|author|dispatcher|station/);
  });

  it('can be cancelled before review, not after', async () => {
    const citizen = await h.signUp('citizen');
    const verifier = await h.signUp('government_verifier');
    const early = (await h.as(citizen).post('/reports/disaster', disaster())).body.data
      .id as string;
    const cancelled = await h.as(citizen).post(`/reports/disaster/${early}/cancel`);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data).toMatchObject({ status: 'cancelled', canCancel: false });
    expect((await h.as(citizen).post(`/reports/disaster/${early}/cancel`)).status).toBe(409);

    const late = (await h.as(citizen).post('/reports/disaster', disaster())).body.data.id as string;
    await h.as(verifier).post(`/gov/reports/${late}/start-review`);
    const refused = await h.as(citizen).post(`/reports/disaster/${late}/cancel`);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('REPORT_NOT_CANCELLABLE');
  });

  it('lets a citizen answer an information request', async () => {
    const citizen = await h.signUp('citizen');
    const verifier = await h.signUp('government_verifier');
    const id = (await h.as(citizen).post('/reports/disaster', disaster())).body.data.id as string;
    expect(
      (await h.as(citizen).post(`/reports/disaster/${id}/respond`, { message: 'Nobody asked yet' }))
        .body.error.code,
    ).toBe('NO_INFORMATION_REQUESTED');

    await h.as(verifier).post(`/gov/reports/${id}/start-review`);
    await h.as(verifier).post(`/gov/reports/${id}/request-info`, {
      message: 'Please confirm the name of the nearest school.',
    });
    const waiting = (await h.as(citizen).get(`/reports/disaster/${id}`)).body.data;
    expect(waiting).toMatchObject({
      status: 'more_information_needed',
      canRespond: true,
      canCancel: true,
    });
    expect(waiting.timeline.at(-1).message).toBe(
      'More information is needed: Please confirm the name of the nearest school.',
    );

    const answered = await h
      .as(citizen)
      .post(`/reports/disaster/${id}/respond`, { message: 'Shree Janata School.' });
    expect(answered.body.data).toMatchObject({ status: 'under_review', canRespond: false });
  });
});

describe('police reports and SOS', () => {
  it('routes by jurisdiction polygon first', async () => {
    const citizen = await h.signUp('citizen');
    const near = await PoliceStationModel.create({
      name: 'Nearest',
      code: 'NEAR-01',
      districtCode: 'KTM',
      location: { type: 'Point', coordinates: [85.3241, 27.7173] },
    });
    const owner = await PoliceStationModel.create({
      name: 'Owner',
      code: 'OWN-01',
      districtCode: 'KTM',
      location: { type: 'Point', coordinates: [85.4, 27.8] },
      jurisdiction: square(85.324, 27.7172, 0.01),
    });
    const res = await h.as(citizen).post('/reports/police', police());
    expect(res.status).toBe(201);
    const stored = await PoliceCaseModel.findById(res.body.data.id);
    expect(String(stored?.station)).toBe(String(owner._id)); // contains the point, even though `near` is closer
    expect(String(stored?.station)).not.toBe(String(near._id));
    expect(res.body.data).toMatchObject({
      kind: 'police',
      status: 'received',
      isSos: false,
      category: 'theft',
    });
    expect(res.body.data.caseNumber).toMatch(/^PC-\d{4}-\d{6}$/);
  });

  it('falls back to the nearest active station, skipping inactive ones', async () => {
    const citizen = await h.signUp('citizen');
    await PoliceStationModel.create({
      name: 'Closest but closed',
      code: 'OFF-01',
      districtCode: 'KTM',
      status: 'inactive',
      location: { type: 'Point', coordinates: [85.3241, 27.7173] },
    });
    const open = await PoliceStationModel.create({
      name: 'Open',
      code: 'OPEN-01',
      districtCode: 'KTM',
      location: { type: 'Point', coordinates: [85.35, 27.72] },
    });
    const res = await h.as(citizen).post('/reports/police', police());
    expect(String((await PoliceCaseModel.findById(res.body.data.id))?.station)).toBe(
      String(open._id),
    );
  });

  it('says so clearly when no station can take the case (and points to the emergency number)', async () => {
    const citizen = await h.signUp('citizen');
    const res = await h.as(citizen).post('/reports/police', police());
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('NO_STATION_AVAILABLE');
    expect(res.body.error.message).toMatch(/emergency number/i);
    expect(await PoliceCaseModel.countDocuments()).toBe(0);
    // A coverage gap is an operational emergency: it must reach the error log (and alerting).
    expect(h.serverErrors.splice(0).join()).toContain('NO_STATION_AVAILABLE');
  });

  it('SOS needs only a location and creates a critical case with a 60-second acknowledgement deadline', async () => {
    const citizen = await h.signUp('citizen');
    await h.defaultStation();
    const before = Date.now();
    const res = await h.as(citizen).post('/sos', { location });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      isSos: true,
      status: 'received',
      description: 'SOS emergency alert',
    });
    expect(res.body.data.timeline).toBeUndefined();

    const stored = await PoliceCaseModel.findById(res.body.data.id);
    expect(stored).toMatchObject({ priority: 'critical', priorityRank: 0, source: 'sos' });
    const deadline = stored!.ackDeadlineAt!.getTime() - before;
    expect(deadline).toBeGreaterThan(55_000);
    expect(deadline).toBeLessThan(65_000);

    const detail = (await h.as(citizen).get(`/reports/police/${res.body.data.id}`)).body.data;
    expect(detail.timeline[0].message).toMatch(/SOS was received/);
    expect(detail.timeline[0].message).toMatch(/emergency number/);
  });

  it('is idempotent for SOS retries and never lets a citizen choose staff-only fields', async () => {
    const citizen = await h.signUp('citizen');
    await h.defaultStation();
    const key = 'sos-key-0001-abcdef';
    const send = () =>
      h.api
        .post('/api/v1/sos')
        .set('Authorization', citizen.bearer)
        .set('Idempotency-Key', key)
        .send({ location });
    expect((await send()).status).toBe(201);
    expect((await send()).status).toBe(200);
    expect(await PoliceCaseModel.countDocuments()).toBe(1);
    for (const extra of [
      { priority: 'low' },
      { station: '0123456789abcdef01234567' },
      { status: 'closed' },
      { category: 'other' },
    ]) {
      expect(
        (await h.as(citizen).post('/sos', { location, ...extra })).status,
        JSON.stringify(extra),
      ).toBe(400);
    }
    expect(
      (await h.as(citizen).post('/reports/police', police({ category: 'disaster_support' })))
        .status,
    ).toBe(400); // staff-only category
  });

  it('shows the citizen only controlled wording — no officer, station or internal detail', async () => {
    const citizen = await h.signUp('citizen');
    await h.defaultStation();
    const res = await h.as(citizen).post('/reports/police', police());
    expect(res.status).toBe(201);
    const body = JSON.stringify(
      (await h.as(citizen).get(`/reports/police/${res.body.data.id}`)).body,
    );
    expect(body).not.toMatch(
      /"(station|dispatcher|priority|priorityRank|officer|assignments?|reporter|reporterPseudonym|ackDeadlineAt|idempotencyKey)"/,
    );
  });

  it('lists my police reports separately from disaster reports, with status filtering', async () => {
    const citizen = await h.signUp('citizen');
    await h.defaultStation();
    await h.as(citizen).post('/reports/police', police());
    await h.as(citizen).post('/sos', { location });
    await h.as(citizen).post('/reports/disaster', disaster());
    const list = await h.as(citizen).get('/reports/police/mine');
    expect(list.body.data).toHaveLength(2);
    expect(list.body.data.every((r: { kind: string }) => r.kind === 'police')).toBe(true);
    expect(
      (await h.as(citizen).get('/reports/police/mine?status=responder_assigned')).body.data,
    ).toHaveLength(0);
    expect(
      (await h.as(citizen).get('/reports/police/mine?status=received')).body.data,
    ).toHaveLength(2);
  });
});
