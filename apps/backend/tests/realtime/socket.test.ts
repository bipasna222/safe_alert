import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import type { Server } from 'socket.io';
import { PoliceOfficerModel } from '../../src/modules/police/policeOfficer.model.js';
import { PoliceStationModel } from '../../src/modules/police/policeStation.model.js';
import { SOCKET_PATH, createSocketServer } from '../../src/modules/realtime/socket.gateway.js';
import { createHarness, type TestUser } from '../helpers/harness.js';
import { approvedZone } from '../helpers/govFlows.js';
import { useTestDatabase } from '../helpers/testDatabase.js';

/** Real Socket.IO server and client over a real HTTP port, sharing the API's context. */
useTestDatabase();
const h = createHarness({ http: { corsOrigins: ['https://gov.example.test'] } });
let http: HttpServer;
let io: Server;
let url: string;
const open: Socket[] = [];

beforeAll(async () => {
  http = createServer(h.app);
  io = createSocketServer(http, h.ctx, { revalidateMs: 200 });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});
afterEach(() => {
  for (const socket of open.splice(0)) socket.disconnect();
});
afterAll(async () => {
  await new Promise<void>((resolve) => void io.close(() => resolve()));
});

function socket(namespace: string, user?: TestUser | { token: string }): Socket {
  const token = user ? ('accessToken' in user ? user.accessToken : user.token) : undefined;
  const s = connect(`${url}/${namespace}`, {
    path: SOCKET_PATH,
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
    ...(token !== undefined ? { auth: { token } } : {}),
  });
  open.push(s);
  // Listen from the start: the server may confirm before the test gets round to asking.
  const promise = new Promise<void>((resolve, reject) => {
    s.once('ready', () => resolve());
    s.once('connect_error', (err: Error & { data?: { code?: string } }) =>
      reject(new Error(err.data?.code ?? err.message)),
    );
  });
  promise.catch(() => undefined);
  readiness.set(s, promise);
  return s;
}
const readiness = new WeakMap<Socket, Promise<void>>();
/** Resolves once the server has joined the socket's rooms, or rejects with the refusal code. */
const ready = (s: Socket) => readiness.get(s)!;
const refusal = (s: Socket) =>
  ready(s).then(
    () => 'connected',
    (e: Error) => e.message,
  );
const next = <T>(s: Socket, event: string, ms = 2000) =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no ${event} within ${ms} ms`)), ms);
    s.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
/** Collects events for a while, to prove something did NOT arrive. */
const collect = async (s: Socket, event: string, ms = 300) => {
  const got: unknown[] = [];
  s.on(event, (p: unknown) => got.push(p));
  await new Promise((r) => setTimeout(r, ms));
  return got;
};
const emitLocation = (s: Socket, payload: unknown) =>
  s.timeout(2000).emitWithAck('officer:location', payload) as Promise<{
    ok: boolean;
    code?: string;
    retryAfterMs?: number;
  }>;

describe('connection security', () => {
  it('refuses missing, forged and revoked tokens', async () => {
    expect(await refusal(socket('government'))).toBe('AUTH_REQUIRED');
    expect(await refusal(socket('government', { token: 'not-a-jwt' }))).toBe('AUTH_TOKEN_INVALID');
    const admin = await h.signUp('government_admin');
    await h.as(admin).post('/auth/logout', {});
    expect(await refusal(socket('government', admin))).toBe('AUTH_SESSION_REVOKED');
  });

  it('admits each organisation to its own namespace only', async () => {
    const citizen = await h.signUp('citizen');
    const gov = await h.signUp('government_verifier');
    const officer = await h.signUp('police_officer');
    expect(await refusal(socket('citizen', citizen))).toBe('connected');
    expect(await refusal(socket('government', gov))).toBe('connected');
    expect(await refusal(socket('police', officer))).toBe('connected');
    for (const [ns, user] of [
      ['government', citizen],
      ['police', citizen],
      ['citizen', gov],
      ['police', gov],
      ['government', officer],
    ] as const) {
      expect(await refusal(socket(ns, user)), `${user.role} → ${ns}`).toBe('FORBIDDEN');
    }
    expect(await refusal(socket('admin', gov))).toMatch(/Invalid namespace/);
  });

  it('disconnects a live socket when the session is signed out', async () => {
    const gov = await h.signUp('government_admin');
    const s = socket('government', gov);
    await ready(s);
    const revoked = next(s, 'auth:revoked');
    await h.as(gov).post('/auth/logout', {});
    await revoked;
    await new Promise((r) => setTimeout(r, 50));
    expect(s.connected).toBe(false);
  });
});

describe('alert events', () => {
  it('tells government dashboards and citizen apps when an alert is issued, without identities', async () => {
    const verifier = await h.signUp('government_verifier');
    const approver = await h.signUp('government_admin');
    const zoneId = await approvedZone(h, verifier, approver);
    const dashboard = socket('government', verifier);
    const app = socket('citizen', await h.signUp('citizen'));
    const officer = socket('police', await h.signUp('police_officer'));
    await Promise.all([ready(dashboard), ready(app), ready(officer)]);

    const onDashboard = next<Record<string, unknown>>(dashboard, 'alert:changed');
    const onApp = next<Record<string, unknown>>(app, 'alert:changed');
    const onPolice = collect(officer, 'alert:changed');
    const res = await h.as(approver).post('/gov/alerts', {
      zoneId,
      level: 'advisory',
      title: { en: 'Heavy rain' },
      body: { en: 'Prepare to move to higher ground.' },
    });
    const expected = {
      alertId: res.body.data.id,
      kind: 'alert',
      level: 'advisory',
      status: 'active',
      zoneId,
    };
    expect(await onDashboard).toMatchObject(expected);
    expect(await onApp).toMatchObject(expected);
    expect(await onPolice).toEqual([]);
    expect(JSON.stringify(await onDashboard)).not.toContain(approver.id);
  });
});

describe('officer location', () => {
  async function station(code: string) {
    return PoliceStationModel.create({
      name: `Station ${code}`,
      code,
      districtCode: 'KTM',
      location: { type: 'Point', coordinates: [85.32, 27.7] },
    });
  }

  it('reaches only the command rooms (dispatchers/admins) of the officer’s own stations', async () => {
    const mine = await station('LOC-A');
    const other = await station('LOC-B');
    const officer = await h.signUp('police_officer', {
      stationIds: [mine._id],
      dutyStatus: 'on_duty',
    });
    const dispatcher = socket('police', await h.signUp('dispatcher', { stationIds: [mine._id] }));
    const admin = socket(
      'police',
      await h.signUp('police_admin', { stationIds: [mine._id, other._id] }),
    );
    const elsewhere = socket('police', await h.signUp('dispatcher', { stationIds: [other._id] }));
    const colleague = socket(
      'police',
      await h.signUp('police_officer', { stationIds: [mine._id], dutyStatus: 'on_duty' }),
    );
    const device = socket('police', officer);
    await Promise.all([dispatcher, admin, elsewhere, colleague, device].map(ready));

    const seen = next<Record<string, unknown>>(dispatcher, 'officer:location');
    const seenByAdmin = next(admin, 'officer:location');
    const leaked = [collect(elsewhere, 'officer:location'), collect(colleague, 'officer:location')];
    expect(
      await emitLocation(device, { longitude: 85.3241, latitude: 27.7172, accuracyMeters: 12 }),
    ).toMatchObject({ ok: true });
    expect(await seen).toMatchObject({
      officerId: officer.id,
      location: { type: 'Point', coordinates: [85.3241, 27.7172] },
      accuracyMeters: 12,
    });
    await seenByAdmin;
    expect(await Promise.all(leaked)).toEqual([[], []]);
    expect(
      (await PoliceOfficerModel.findOne({ user: officer._id }).lean())?.lastLocation?.coordinates,
    ).toEqual([85.3241, 27.7172]);
  });

  it('accepts positions only from on-duty officers, validated and rate-limited', async () => {
    const officer = await h.signUp('police_officer', { dutyStatus: 'on_duty' });
    const s = socket('police', officer);
    await ready(s);
    expect(await emitLocation(s, { longitude: 27.7, latitude: 85.3 })).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
    }); // swapped
    expect(await emitLocation(s, { longitude: 85.3, latitude: 27.7, extra: 1 })).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
    });
    expect(await emitLocation(s, 'here')).toMatchObject({ ok: false, code: 'VALIDATION_FAILED' });
    expect(await emitLocation(s, { longitude: 85.3, latitude: 27.7 })).toMatchObject({ ok: true });
    expect(await emitLocation(s, { longitude: 85.31, latitude: 27.7 })).toMatchObject({
      ok: false,
      code: 'RATE_LIMITED',
      retryAfterMs: expect.any(Number),
    });

    // Off duty: refused, and the stored position stays erased.
    await h.as(officer).put('/police/me/duty', { dutyStatus: 'off_duty' });
    const offDuty = socket('police', officer);
    await ready(offDuty);
    expect(await emitLocation(offDuty, { longitude: 85.3, latitude: 27.7 })).toMatchObject({
      ok: false,
      code: 'NOT_ON_DUTY',
    });
    expect(
      (await PoliceOfficerModel.findOne({ user: officer._id }).lean())?.lastLocation,
    ).toBeUndefined();

    // Dispatchers are not tracked.
    const dispatcher = socket('police', await h.signUp('dispatcher', { dutyStatus: 'on_duty' }));
    await ready(dispatcher);
    expect(await emitLocation(dispatcher, { longitude: 85.3, latitude: 27.7 })).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    });
  });

  it('the REST duty endpoint broadcasts the same way', async () => {
    const st = await station('LOC-REST');
    const officer = await h.signUp('police_officer', { stationIds: [st._id] });
    const dispatcher = socket('police', await h.signUp('dispatcher', { stationIds: [st._id] }));
    await ready(dispatcher);
    const duty = next(dispatcher, 'officer:duty');
    const location = next(dispatcher, 'officer:location');
    await h.as(officer).put('/police/me/duty', {
      dutyStatus: 'on_duty',
      location: { longitude: 85.33, latitude: 27.71 },
    });
    expect(await duty).toEqual({ officerId: officer.id, dutyStatus: 'on_duty' });
    expect(await location).toMatchObject({
      officerId: officer.id,
      location: { coordinates: [85.33, 27.71] },
    });
  });
});
