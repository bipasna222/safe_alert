import { createFakeFetch, memoryStore, ok } from '@/test/fakeFetch';
import { disasterReport, notification, pageMeta, policeReport, tokens, zone } from '@/test/fixtures';
import { ApiClient, type StoredSession } from './client';
import { createEndpoints } from './endpoints';

const BASE = 'https://api.test/api/v1';

function setup() {
  const fake = createFakeFetch(BASE);
  const store = memoryStore<StoredSession>({ accessToken: 'access-0', refreshToken: 'refresh-0', accessExpiresAt: Date.now() + 600_000 });
  const client = new ApiClient({ baseUrl: BASE, store, fetch: fake.fetch, sleep: () => Promise.resolve() });
  return { fake, api: createEndpoints(client), client };
}

const location = { latitude: 27.7172, longitude: 85.324, source: 'gps' as const, accuracyMeters: 8 };

describe('endpoints', () => {
  it('submits a disaster report with an Idempotency-Key and reports a replay', async () => {
    const { fake, api } = setup();
    const created = disasterReport();
    fake.on('POST', '/reports/disaster', { status: 201, body: { success: true, data: created } }, ok(created, undefined, { 'Idempotent-Replayed': 'true' }));
    const input = { category: 'flood' as const, description: 'Water rising fast', location, media: [] };

    const first = await api.reports.createDisaster(input, 'key-123');
    expect(first).toEqual({ report: created, replayed: false });
    expect(fake.calls[0]!.headers['Idempotency-Key']).toBe('key-123');
    expect(fake.calls[0]!.body).toEqual(input);

    const again = await api.reports.createDisaster(input, 'key-123');
    expect(again.replayed).toBe(true);
  });

  it('retries a report submission after a dropped connection with the SAME key', async () => {
    const { fake, api } = setup();
    const created = policeReport();
    fake.on('POST', '/reports/police', new TypeError('Network request failed'), ok(created));
    const result = await api.reports.createPolice({ category: 'theft', description: 'Bike stolen', location, media: [] }, 'key-9');
    expect(result.report.caseNumber).toBe(created.caseNumber);
    expect(fake.callsTo('POST', '/reports/police').map((c) => c.headers['Idempotency-Key'])).toEqual(['key-9', 'key-9']);
  });

  it('pages through my reports with the cursor', async () => {
    const { fake, api } = setup();
    fake.on('GET', '/reports/disaster/mine', ok([disasterReport()], pageMeta(1, 'cursor-2')));
    const page = await api.reports.listDisaster({ cursor: 'cursor-1' });
    expect(page.items).toHaveLength(1);
    expect(page.meta.nextCursor).toBe('cursor-2');
    expect(fake.calls[0]!.path).toBe('/reports/disaster/mine?limit=20&cursor=cursor-1');
  });

  it('asks for active danger zones WITHOUT identifying the person', async () => {
    const { fake, api } = setup();
    fake.on('GET', '/zones/active', ok([zone()], pageMeta(1)));
    await api.zones.active({ lat: 27.7, lng: 85.3 });
    expect(fake.calls[0]!.headers.Authorization).toBeUndefined();
    expect(fake.calls[0]!.path).toContain('lng=85.3');
    expect(fake.calls[0]!.path).toContain('lat=27.7');
  });

  it('reads notifications and the unread count', async () => {
    const { fake, api } = setup();
    fake.on('GET', '/notifications', ok([notification()], pageMeta(1)));
    fake.on('GET', '/notifications/unread-count', ok({ unread: 3 }));
    await expect(api.notifications.list({ unread: true })).resolves.toMatchObject({ items: [expect.any(Object)] });
    expect(fake.calls[0]!.path).toContain('unread=true');
    await expect(api.notifications.unreadCount()).resolves.toBe(3);
  });

  it('logs out with the installation id so the server forgets this device', async () => {
    const { fake, api } = setup();
    fake.on('POST', '/auth/logout', ok({ message: 'Signed out' }));
    await api.auth.logout('install-1');
    expect(fake.calls[0]!.body).toEqual({ installationId: 'install-1' });
  });

  it('stores tokens after login', async () => {
    const { fake, api, client } = setup();
    await client.clearSession();
    fake.on('POST', '/auth/login', ok({ user: { id: 'u1', role: 'citizen', displayName: 'A', phoneVerified: false, language: 'ne', mustChangePassword: false, createdAt: '2026-01-01T00:00:00Z' }, tokens: tokens(5) }));
    const result = await api.auth.login('9841234567', 'secret123');
    expect(result.user.language).toBe('ne');
    expect(fake.calls[0]!.headers.Authorization).toBeUndefined();
    expect(fake.calls[0]!.body).toEqual({ identifier: '9841234567', password: 'secret123' });
  });
});
