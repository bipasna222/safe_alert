/**
 * End-to-end: the dashboard's OWN API client (src/api/endpoints.ts) against the REAL backend
 * application and an in-memory MongoDB. This proves the client and the server agree on every
 * path, body and response shape used by the dashboard's workflows, and that the server-side
 * rules the UI relies on (permissions, four-eyes, approved-zones-only alerts) hold.
 */
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createHarness, PASSWORD, type TestUser } from '../../../backend/tests/helpers/harness';
import { useTestDatabase } from '../../../backend/tests/helpers/testDatabase';
import { shareLocation } from '../../../backend/tests/helpers/govFlows';
import { currentContent, updateBody } from '../../src/lib/alertContent';
import { toGeometry, type LngLat } from '../../src/lib/geo';

useTestDatabase();
const h = createHarness();

let server: Server;
let client: typeof import('../../src/api/endpoints');
let http: typeof import('../../src/api/client');
let ApiError: typeof import('../../src/api/client').ApiError;

/**
 * Node's fetch has no cookie jar. This minimal one stands in for the browser, so the dashboard's
 * real cookie-based session restore (`refreshSession`) runs against the real server.
 */
const jar = new Map<string, string>();
const realFetch = globalThis.fetch;
function browserLikeFetch(input: RequestInfo | URL, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (init.credentials === 'include' && jar.size) headers.set('Cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '));
  return realFetch(input, { ...init, headers }).then((res) => {
    for (const line of res.headers.getSetCookie()) {
      const [pair = '', ...attrs] = line.split(';');
      const [name = '', value = ''] = pair.split('=');
      const expired = attrs.some((a) => /max-age=0|expires=thu, 01 jan 1970/i.test(a.trim())) || value === '';
      if (expired) jar.delete(name.trim());
      else jar.set(name.trim(), value);
    }
    return res;
  });
}

beforeAll(async () => {
  server = h.app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  vi.stubEnv('VITE_API_URL', `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`);
  vi.stubGlobal('fetch', browserLikeFetch);
  client = await import('../../src/api/endpoints');
  http = await import('../../src/api/client');
  ({ ApiError } = http);
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

/** Signs in through the dashboard's login call (the client holds one session at a time). */
const signIn = (user: TestUser) => client.auth.login(user.identifier, PASSWORD);
const refusal = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('expected the API to refuse');
};

/** What an official draws on the map: a ring of points they placed, around the river bank. */
const drawn: LngLat[] = [[85.30, 27.68], [85.34, 27.68], [85.34, 27.72], [85.30, 27.72]];
const reportAt = (lng: number, lat: number, description: string) => ({ category: 'flood', description, location: { longitude: lng, latitude: lat, accuracyMeters: 10, source: 'gps' } });
const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

describe('government dashboard workflows against the real API', () => {
  it('runs the full report → zone → approval → alert → update → cancel → lift → audit workflow', async () => {
    const citizen = await h.signUp('citizen');
    const verifier = await h.signUp('government_verifier', { displayName: 'Vik Verifier' });
    const admin1 = await h.signUp('government_admin', { displayName: 'Asha Admin' });
    const admin2 = await h.signUp('government_admin', { displayName: 'Bina Admin' });

    for (const text of ['River overflowing near the school.', 'Water entering houses on the east bank.']) {
      expect((await h.as(citizen).post('/reports/disaster', reportAt(85.32, 27.7, text))).status).toBe(201);
    }

    // ── Sign-in and the dashboard as a verifier ──
    const session = await signIn(verifier);
    expect(session.user.role).toBe('government_verifier');
    expect(session.user.permissions).not.toContain('zone:approve');
    expect((await client.auth.me()).displayName).toBe('Vik Verifier');
    const before = await client.stats.get();
    expect(before.reports).toMatchObject({ total: 2, pending: 2, verified: 0, rejected: 0 });
    expect(await refusal(client.audit.list())).toMatchObject({ status: 403 });

    // ── Report management: verify one with an internal note, reject the other ──
    const queue = await client.reports.list({ status: 'submitted', order: 'asc' });
    expect(queue.items).toHaveLength(2);
    const [first, second] = queue.items as [NonNullable<(typeof queue.items)[0]>, NonNullable<(typeof queue.items)[0]>];
    expect(first.reporterPseudonym).toBeTruthy();
    expect(first).not.toHaveProperty('phone');
    await client.reports.action(first.id, 'start-review');
    expect((await client.reports.action(first.id, 'verify', { note: 'Matches the river gauge.' })).status).toBe('verified');
    await client.reports.action(second.id, 'start-review');
    expect((await client.reports.action(second.id, 'reject', { reason: 'Photo shows a different place.' })).status).toBe('rejected');
    const detail = await client.reports.get(first.id);
    expect(detail.timeline?.some((t) => t.note === 'Matches the river gauge.' && t.visibility === 'internal')).toBe(true);
    expect((await client.stats.get()).reports).toMatchObject({ verified: 1, rejected: 1, pending: 0 });

    // Verifying a report creates NO zone: a report point is only an incident point.
    expect((await client.zones.list()).items).toHaveLength(0);

    // ── Define the affected area: draft (drawn polygon) → edit → submit ──
    const draft = await client.zones.create({ title: 'Bagmati flood zone', hazardType: 'flood', severity: 'high', geometry: toGeometry([drawn]), evidenceReportIds: [first.id] });
    expect(draft).toMatchObject({ status: 'draft', evidenceReports: [first.id], draftedBy: { name: 'Vik Verifier' } });
    expect(draft.geometry).toEqual(toGeometry([drawn])); // exactly what was drawn — nothing derived from the report point
    expect(draft.areaKm2).toBeGreaterThan(17);
    const publicBefore = await h.as(citizen).get('/zones/active');
    expect(publicBefore.body.data).toHaveLength(0); // drafts are never public
    const edited = await client.zones.update(draft.id, { title: 'Bagmati flood zone (east bank)' });
    expect(edited.title).toBe('Bagmati flood zone (east bank)');
    // Not yet approved → no alert can target it (verifier also lacks the permission entirely).
    expect(await refusal(client.alerts.issue({ zoneId: draft.id, level: 'advisory', title: { en: 'Test' }, body: { en: 'Test body' }, informDistrictCodes: [] }))).toMatchObject({ status: 403 });
    const pending = await client.zones.submit(draft.id, inHours(48));
    expect(pending.status).toBe('pending_approval');
    expect(await refusal(client.zones.approve(draft.id))).toMatchObject({ status: 403 });

    // ── Admin 1: a pending zone cannot be alerted; approve; then alert ──
    await signIn(admin1);
    expect(await refusal(client.alerts.issue({ zoneId: draft.id, level: 'advisory', title: { en: 'Heavy rain' }, body: { en: 'Prepare now.' }, informDistrictCodes: [] }))).toMatchObject({ status: 409, code: 'ZONE_NOT_APPROVED' });
    const approved = await client.zones.approve(draft.id, 'Boundary checked against the district map.');
    expect(approved).toMatchObject({ status: 'approved', effectiveStatus: 'approved', approvedBy: { name: 'Asha Admin' } });
    expect((await h.as(citizen).get('/zones/active')).body.data).toHaveLength(1);
    expect((await client.zones.list({ status: 'active' })).items.map((z) => z.id)).toEqual([draft.id]);

    await shareLocation(h, citizen, 85.32, 27.7); // the citizen is inside the drawn area
    const critical = { zoneId: draft.id, level: 'critical' as const, title: { en: 'Flood warning', ne: 'बाढी चेतावनी' }, body: { en: 'Move to higher ground now.' }, informDistrictCodes: ['KTM'] };
    const unconfirmed = await refusal(client.alerts.issue(critical));
    expect(unconfirmed.status).toBe(400);
    expect(JSON.stringify(unconfirmed.details)).toContain('CONFIRMATION_REQUIRED');
    const alert = await client.alerts.issue({ ...critical, confirm: true });
    expect(alert).toMatchObject({ status: 'active', level: 'critical', audience: { inside: 1 } });

    // ── Updates: the dashboard sends full content, so the second update keeps the first one's body ──
    let live = await client.alerts.get(alert.id);
    let now = currentContent(live);
    await client.alerts.update(alert.id, updateBody({ ...now, bodyEn: 'The bridge is closed; use the north road.' }, now));
    live = await client.alerts.get(alert.id);
    now = currentContent(live);
    await client.alerts.update(alert.id, updateBody({ ...now, titleEn: 'Flood warning — bridge closed' }, now));
    live = await client.alerts.get(alert.id);
    expect(live.history?.filter((r) => r.kind === 'update')).toHaveLength(2);
    expect(currentContent(live)).toMatchObject({ level: 'critical', titleEn: 'Flood warning — bridge closed', bodyEn: 'The bridge is closed; use the north road.', titleNe: 'बाढी चेतावनी' });
    expect(live.delivery).toMatchObject({ channel: 'in_app' });

    // ── Notification history ──
    const history = await client.alerts.list();
    expect(history.items).toHaveLength(1);
    expect(history.items[0]).toMatchObject({ id: alert.id, updates: 2 });

    // ── A zone with an active alert cannot be lifted; all-clear first ──
    expect(await refusal(client.zones.lift(draft.id, 'Water levels have receded.'))).toMatchObject({ status: 409, code: 'ZONE_HAS_ACTIVE_ALERTS' });
    const cancelled = await client.alerts.cancel(alert.id, { type: 'all_clear', reason: 'Water below the danger mark.' });
    expect(cancelled).toMatchObject({ status: 'cancelled', cancellation: { type: 'all_clear' } });
    expect(await refusal(client.alerts.update(alert.id, { body: { en: 'Too late' } }))).toMatchObject({ status: 409, code: 'ALERT_CANCELLED' });
    expect((await client.zones.lift(draft.id, 'Water levels have receded.')).status).toBe('lifted');
    expect((await h.as(citizen).get('/zones/active')).body.data).toHaveLength(0);

    // ── Audit log ──
    const zoneAudit = await client.audit.list({ action: 'zone' });
    expect(zoneAudit.items.map((e) => e.action)).toEqual(expect.arrayContaining(['zone.create_draft', 'zone.update_draft', 'zone.submit', 'zone.approve', 'zone.lift']));
    const alertAudit = await client.audit.list({ action: 'alert' });
    expect(alertAudit.items.map((e) => e.action).sort()).toEqual(['alert.cancel', 'alert.issue', 'alert.update', 'alert.update']);
    expect((await client.audit.list({ action: 'report.verify' })).items).toHaveLength(1);

    await signIn(admin2); // keeps admin2 used; also proves switching sessions works
    expect((await client.alerts.get(alert.id)).status).toBe('cancelled');
  });

  it('enforces four-eyes: an admin cannot approve a zone they drew, another admin can; amendments keep the old version live', async () => {
    const admin1 = await h.signUp('government_admin');
    const admin2 = await h.signUp('government_admin');

    await signIn(admin1);
    const zone = await client.zones.create({ title: 'Landslide slope', hazardType: 'landslide', severity: 'severe', geometry: toGeometry([drawn]) });
    await client.zones.submit(zone.id, inHours(24));
    expect(await refusal(client.zones.approve(zone.id))).toMatchObject({ status: 403, code: 'SEPARATION_OF_DUTIES' });

    await signIn(admin2);
    expect((await client.zones.returnToDraft(zone.id, 'Extend 500 m to the east.')).status).toBe('draft');
    await signIn(admin1);
    const fixed = await client.zones.get(zone.id);
    expect(fixed.returnComment).toBe('Extend 500 m to the east.');
    const wider: LngLat[] = drawn.map(([x, y], i) => [i === 1 || i === 2 ? x + 0.005 : x, y]);
    await client.zones.update(zone.id, { geometry: toGeometry([wider]) });
    await client.zones.submit(zone.id, inHours(24));
    await signIn(admin2);
    expect((await client.zones.approve(zone.id)).status).toBe('approved');

    // Amend: a new draft version; the approved one stays active until the new one is approved.
    await signIn(admin1);
    const v2 = await client.zones.amend(zone.id);
    expect(v2).toMatchObject({ status: 'draft', version: 2, supersedes: zone.id });
    expect((await client.zones.list({ status: 'active' })).items.map((z) => z.id)).toEqual([zone.id]);
    await client.zones.discard(v2.id);
    expect(await refusal(client.zones.get(v2.id))).toMatchObject({ status: 404 });
  });

  it('restores a session from the HttpOnly refresh cookie after a reload, and not after sign-out', async () => {
    const admin = await h.signUp('government_admin', { displayName: 'Reload Admin' });
    jar.clear();
    await signIn(admin);
    expect(jar.size).toBeGreaterThan(0); // the refresh token arrived as a cookie, not in page-readable JSON

    http.setAccessToken(null); // a page reload loses the in-memory access token…
    expect(await http.refreshSession()).toBe(true); // …and the cookie brings the session back
    expect((await client.auth.me()).displayName).toBe('Reload Admin');

    await client.auth.logout();
    await new Promise((r) => setTimeout(r, 0)); // let the single-flight refresh slot clear
    expect(await http.refreshSession()).toBe(false);
  });

  it('keeps reporter identity behind an audited reveal', async () => {
    const citizen = await h.signUp('citizen', { displayName: 'Ram Bahadur' });
    const admin = await h.signUp('government_admin');
    await h.as(citizen).post('/reports/disaster', reportAt(85.32, 27.7, 'Landslide blocked the road.'));
    await signIn(admin);
    const [r] = (await client.reports.list()).items;
    expect(JSON.stringify(r)).not.toContain('Ram Bahadur');
    const contact = await client.reports.reveal(r!.id, 'Need to confirm the exact bridge location by phone.');
    expect(contact.displayName).toBe('Ram Bahadur');
    expect((await client.audit.list({ action: 'report.reveal_reporter' })).items).toHaveLength(1);
  });
});
