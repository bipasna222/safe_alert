import { describe, expect, it } from 'vitest';
import { NotificationModel } from '../../src/modules/notifications/notification.model.js';
import { UserLocationModel } from '../../src/modules/users/userLocation.model.js';
import { UserModel } from '../../src/modules/users/user.model.js';
import { createHarness, type TestUser } from '../helpers/harness.js';
import { approvedZone, shareLocation } from '../helpers/govFlows.js';
import { useTestDatabase } from '../helpers/testDatabase.js';

/**
 * Geographic targeting: who counts as INSIDE an approved zone.
 *
 * Distances: at 27.7°N one metre is ≈ 0.00000902° of latitude and ≈ 0.0000101° of longitude.
 * Phones report positions to within metres, so "5 m inside/outside" is the meaningful boundary
 * test; a point placed exactly on an edge (to the centimetre) is documented, not relied on.
 */
useTestDatabase();
const h = createHarness();

const M_LAT = 0.00000902;
const M_LNG = 0.0000101;
const ring = (coords: [number, number][]) => [...coords, coords[0]!];
const box = (w: number, s: number, e: number, n: number) =>
  ring([
    [w, s],
    [e, s],
    [e, n],
    [w, n],
  ]);

let officials: { verifier: TestUser; approver: TestUser; admin: TestUser } | undefined;
async function zone(geometry: object, title = 'Test zone') {
  officials = {
    verifier: await h.signUp('government_verifier'),
    approver: await h.signUp('government_admin'),
    admin: await h.signUp('government_admin'),
  };
  return approvedZone(h, officials.verifier, officials.approver, { geometry, title });
}
async function issue(zoneId: string, extra: Record<string, unknown> = {}) {
  const res = await h.as(officials!.admin).post('/gov/alerts', {
    zoneId,
    level: 'critical',
    confirm: true,
    title: { en: 'Flood warning' },
    body: { en: 'Move to higher ground now.' },
    ...extra,
  });
  if (res.status !== 201) throw new Error(`issue failed: ${JSON.stringify(res.body)}`);
  return res.body.data as { id: string; audience: { inside: number; outside: number } };
}
async function citizenAt(
  lng: number,
  lat: number,
  options: { district?: string; language?: 'en' | 'ne' } = {},
) {
  const citizen = await h.signUp('citizen');
  const patch: Record<string, unknown> = { language: options.language ?? 'en' };
  if (options.district) patch.homeArea = { districtCode: options.district };
  await h.as(citizen).patch('/me', patch);
  const res = await shareLocation(h, citizen, lng, lat);
  if (res.status !== 200) throw new Error(`location failed: ${JSON.stringify(res.body)}`);
  return citizen;
}
const noticeFor = (user: TestUser, alertId?: string) =>
  NotificationModel.findOne({
    user: user._id,
    channel: 'in_app',
    'related.model': 'Alert',
    ...(alertId ? { 'related.id': alertId } : {}),
  }).lean();
const audienceOf = async (user: TestUser, alertId?: string) =>
  (await noticeFor(user, alertId))?.audience ?? 'not notified';

// The default test square: 85.30–85.34 E, 27.68–27.72 N (≈ 3.9 km × 4.4 km).
const W = 85.3,
  E = 85.34,
  S = 27.68,
  N = 27.72,
  MID_LNG = 85.32,
  MID_LAT = 27.7;

describe('inside vs outside the polygon', () => {
  it('counts a position 5 m inside any edge as inside, and 5 m outside any edge as outside', async () => {
    const zoneId = await zone({ type: 'Polygon', coordinates: [box(W, S, E, N)] });
    const inside = {
      west: await citizenAt(W + 5 * M_LNG, MID_LAT),
      east: await citizenAt(E - 5 * M_LNG, MID_LAT),
      south: await citizenAt(MID_LNG, S + 5 * M_LAT),
      north: await citizenAt(MID_LNG, N - 5 * M_LAT),
      swCorner: await citizenAt(W + 5 * M_LNG, S + 5 * M_LAT),
      centre: await citizenAt(MID_LNG, MID_LAT),
    };
    const outside = {
      west: await citizenAt(W - 5 * M_LNG, MID_LAT),
      east: await citizenAt(E + 5 * M_LNG, MID_LAT),
      south: await citizenAt(MID_LNG, S - 5 * M_LAT),
      north: await citizenAt(MID_LNG, N + 5 * M_LAT),
      neCorner: await citizenAt(E + 5 * M_LNG, N + 5 * M_LAT),
      far: await citizenAt(85.6, 27.9),
    };
    const alert = await issue(zoneId);
    for (const [where, user] of Object.entries(inside)) {
      expect(await audienceOf(user), `inside ${where}`).toBe('inside_zone');
    }
    for (const [where, user] of Object.entries(outside)) {
      expect(await audienceOf(user), `outside ${where}`).toBe('not notified');
    }
    expect(alert.audience).toEqual({ inside: 6, outside: 0 });
  });

  it('follows the edges as DRAWN on long zones, not the curved great-circle edges MongoDB uses', async () => {
    // 2° wide: a great-circle arc between (84,27) and (86,27) runs ~400 m north of the
    // straight line drawn on the map. Without densifying the query polygon, people just
    // inside the southern boundary would be missed, and people just outside the northern
    // boundary would be alerted.
    const zoneId = await zone(
      { type: 'Polygon', coordinates: [box(84, 27, 86, 28)] },
      'Large zone',
    );
    const justInsideSouth = await citizenAt(85, 27 + 100 * M_LAT); // 100 m inside, mid-edge
    const justOutsideNorth = await citizenAt(85, 28 + 100 * M_LAT); // 100 m outside, mid-edge
    const justInsideNorth = await citizenAt(85, 28 - 100 * M_LAT);
    const justOutsideSouth = await citizenAt(85, 27 - 100 * M_LAT);
    await issue(zoneId);
    expect(await audienceOf(justInsideSouth)).toBe('inside_zone');
    expect(await audienceOf(justInsideNorth)).toBe('inside_zone');
    expect(await audienceOf(justOutsideNorth)).toBe('not notified');
    expect(await audienceOf(justOutsideSouth)).toBe('not notified');
  });

  it('excludes a hole (e.g. high ground declared safe) and includes every part of a MultiPolygon', async () => {
    const holed = await zone({
      type: 'Polygon',
      coordinates: [box(W, S, E, N), box(85.315, 27.695, 85.325, 27.705)],
    });
    const inHole = await citizenAt(MID_LNG, MID_LAT);
    const inRing = await citizenAt(W + 0.002, MID_LAT);
    const holeAlert = await issue(holed);
    expect(await audienceOf(inHole, holeAlert.id)).toBe('not notified');
    expect(await audienceOf(inRing, holeAlert.id)).toBe('inside_zone');

    const multi = await zone({
      type: 'MultiPolygon',
      coordinates: [[box(85.4, 27.6, 85.42, 27.62)], [box(85.5, 27.6, 85.52, 27.62)]],
    });
    const partA = await citizenAt(85.41, 27.61);
    const partB = await citizenAt(85.51, 27.61);
    const between = await citizenAt(85.46, 27.61);
    const multiAlert = await issue(multi);
    expect(await audienceOf(partA, multiAlert.id)).toBe('inside_zone');
    expect(await audienceOf(partB, multiAlert.id)).toBe('inside_zone');
    expect(await audienceOf(between, multiAlert.id)).toBe('not notified');
  });

  it('leaves no gap between two zones that share an edge: a position on the shared edge is in both', async () => {
    const left = await zone(
      { type: 'Polygon', coordinates: [box(85.3, 27.68, 85.34, 27.72)] },
      'Left',
    );
    const right = await zone(
      { type: 'Polygon', coordinates: [box(85.34, 27.68, 85.38, 27.72)] },
      'Right',
    );
    const onSharedEdge = await citizenAt(85.34, 27.7);
    const leftAlert = await issue(left);
    const rightAlert = await issue(right, { title: { en: 'Flood warning (east)' } });
    expect(await audienceOf(onSharedEdge, leftAlert.id)).toBe('inside_zone');
    expect(await audienceOf(onSharedEdge, rightAlert.id)).toBe('inside_zone');
  });
});

describe('consistency with the app’s “am I in a danger zone?” check', () => {
  it('GET /zones/active?lng&lat and the alert fan-out agree at every boundary probe, on small and very large zones', async () => {
    const small = await zone({ type: 'Polygon', coordinates: [box(W, S, E, N)] }, 'Small');
    const large = await zone({ type: 'Polygon', coordinates: [box(84, 27, 86, 28)] }, 'Large');
    // The small zone lies inside the large one, so its probes are always in `large` as well.
    const probes: [string, number, number, ('small' | 'large')[]][] = [
      ['small centre', MID_LNG, MID_LAT, ['small', 'large']],
      ['small 5 m inside south', MID_LNG, S + 5 * M_LAT, ['small', 'large']],
      ['small 5 m outside south', MID_LNG, S - 5 * M_LAT, ['large']],
      ['small 5 m inside north', MID_LNG, N - 5 * M_LAT, ['small', 'large']],
      ['small 5 m outside north', MID_LNG, N + 5 * M_LAT, ['large']],
      ['large 100 m inside south', 85, 27 + 100 * M_LAT, ['large']],
      ['large 100 m outside south', 85, 27 - 100 * M_LAT, []],
      ['large 100 m inside north', 85, 28 - 100 * M_LAT, ['large']],
      ['large 100 m outside north', 85, 28 + 100 * M_LAT, []],
      ['large 300 m outside north', 85, 28 + 300 * M_LAT, []],
    ];
    const people: TestUser[] = [];
    for (const [, lng, lat] of probes) people.push(await citizenAt(lng, lat)); // signUp is not concurrency-safe
    const smallAlert = await issue(small);
    const largeAlert = await issue(large, { title: { en: 'Large flood warning' } });
    for (const [index, [label, lng, lat, expected]] of probes.entries()) {
      const zones = (await h.api.get(`/api/v1/zones/active?lng=${lng}&lat=${lat}`)).body.data as { id: string }[];
      const lookupSaysInside = new Set(zones.map((z) => z.id));
      const alerted = new Set<string>();
      if ((await audienceOf(people[index]!, smallAlert.id)) === 'inside_zone') alerted.add(small);
      if ((await audienceOf(people[index]!, largeAlert.id)) === 'inside_zone') alerted.add(large);
      expect([...lookupSaysInside].sort(), label).toEqual([...alerted].sort());
      expect([...lookupSaysInside].sort(), label).toEqual(expected.map((name) => (name === 'small' ? small : large)).sort());
    }
  });
});

describe('who is eligible', () => {
  it('uses only positions shared within the last 60 minutes', async () => {
    const zoneId = await zone({ type: 'Polygon', coordinates: [box(W, S, E, N)] });
    const fresh = await citizenAt(MID_LNG, MID_LAT);
    const almostStale = await citizenAt(MID_LNG, MID_LAT);
    const stale = await citizenAt(MID_LNG, MID_LAT);
    const ago = (ms: number) => new Date(Date.now() - ms);
    await UserLocationModel.updateOne(
      { user: almostStale._id },
      { $set: { capturedAt: ago(59 * 60_000 + 50_000) } },
    );
    await UserLocationModel.updateOne(
      { user: stale._id },
      { $set: { capturedAt: ago(60 * 60_000 + 10_000) } },
    );
    await issue(zoneId);
    expect(await audienceOf(fresh)).toBe('inside_zone');
    expect(await audienceOf(almostStale)).toBe('inside_zone');
    expect(await audienceOf(stale)).toBe('not notified');
  });

  it('targets active citizens only: never staff, suspended accounts or withdrawn positions', async () => {
    const zoneId = await zone({ type: 'Polygon', coordinates: [box(W, S, E, N)] });
    const citizen = await citizenAt(MID_LNG, MID_LAT);
    const suspended = await citizenAt(MID_LNG, MID_LAT);
    await UserModel.updateOne({ _id: suspended._id }, { $set: { status: 'suspended' } });
    const withdrew = await citizenAt(MID_LNG, MID_LAT);
    await h.as(withdrew).delete('/me/location');
    // A staff member whose position is somehow stored at the same place.
    const staff = await h.signUp('dispatcher');
    await UserLocationModel.create({
      user: staff._id,
      location: { type: 'Point', coordinates: [MID_LNG, MID_LAT] },
      capturedAt: new Date(),
    });

    const alert = await issue(zoneId);
    expect(alert.audience.inside).toBe(1);
    expect(await audienceOf(citizen)).toBe('inside_zone');
    for (const other of [suspended, withdrew, staff])
      expect(await audienceOf(other)).toBe('not notified');
  });

  it('notifies a person once, as INSIDE, when they are inside and also live in an informed district', async () => {
    const zoneId = await zone({ type: 'Polygon', coordinates: [box(W, S, E, N)] });
    const both = await citizenAt(MID_LNG, MID_LAT, { district: 'KTM' });
    const homeOnly = await citizenAt(85.6, 27.9, { district: 'KTM' });
    const neither = await citizenAt(85.6, 27.9, { district: 'KAS' });
    const alert = await issue(zoneId, { informDistrictCodes: ['KTM'] });
    expect(await NotificationModel.countDocuments({ user: both._id, channel: 'in_app' })).toBe(1);
    expect(await audienceOf(both)).toBe('inside_zone');
    expect(await audienceOf(homeOnly)).toBe('outside_zone');
    expect(await audienceOf(neither)).toBe('not notified');
    expect(alert.audience).toEqual({ inside: 1, outside: 1 });
  });

  it('informs nobody outside the polygon unless the official lists districts', async () => {
    const zoneId = await zone({ type: 'Polygon', coordinates: [box(W, S, E, N)] });
    const resident = await citizenAt(85.6, 27.9, { district: 'KTM' });
    expect((await issue(zoneId)).audience).toEqual({ inside: 0, outside: 0 });
    expect(await audienceOf(resident)).toBe('not notified');
  });
});

describe('what each audience is told', () => {
  it('inside: the official warning at critical priority; outside: calm information naming the area, never "you are safe"', async () => {
    const zoneId = await zone({ type: 'Polygon', coordinates: [box(W, S, E, N)] });
    const inside = await citizenAt(MID_LNG, MID_LAT);
    const outsideEn = await citizenAt(85.6, 27.9, { district: 'KTM' });
    const outsideNe = await citizenAt(85.6, 27.9, { district: 'KTM', language: 'ne' });
    await issue(zoneId, {
      informDistrictCodes: ['KTM'],
      areaName: { en: 'Bagmati riverside, Kathmandu', ne: 'बागमती किनार, काठमाडौं' },
      title: { en: 'Flood warning.', ne: 'बाढी चेतावनी' },
    });

    expect(await noticeFor(inside)).toMatchObject({
      priority: 'critical',
      title: 'Flood warning.',
      body: 'Move to higher ground now.',
    });
    const en = await noticeFor(outsideEn);
    expect(en).toMatchObject({
      priority: 'normal',
      title: 'Information: Bagmati riverside, Kathmandu',
    });
    expect(en?.body).toBe(
      'Flood warning. This alert is for people in Bagmati riverside, Kathmandu. If you are there, open SafeAlert for safety instructions.',
    );
    // Neither alarming ("evacuate now") nor falsely reassuring ("you are safe").
    expect(en?.body).not.toMatch(/\b(you are safe|safe|evacuate|immediately|now)\b/i);
    const ne = await noticeFor(outsideNe);
    expect(ne?.title).toBe('जानकारी: बागमती किनार, काठमाडौं');
    expect(ne?.body).toContain('बागमती किनार, काठमाडौं');
  });

  it('falls back to the zone title when no area name is given', async () => {
    const zoneId = await zone(
      { type: 'Polygon', coordinates: [box(W, S, E, N)] },
      'Melamchi valley',
    );
    const outside = await citizenAt(85.6, 27.9, { district: 'SIN' });
    await issue(zoneId, { informDistrictCodes: ['SIN'] });
    expect((await noticeFor(outside))?.title).toBe('Information: Melamchi valley');
  });
});
