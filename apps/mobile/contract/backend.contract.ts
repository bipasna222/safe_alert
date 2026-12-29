/**
 * Contract test: the mobile app's REAL API client (src/api/client.ts + endpoints.ts) against
 * the REAL backend (apps/backend createApplication) on an in-memory MongoDB, over HTTP.
 *
 * It proves the request bodies the app sends are accepted by the backend's strict schemas,
 * and that every response the app reads passes the app's runtime schemas.
 *
 *   npm run test:contract -w @safealert/mobile
 *
 * Uses `mongod` from PATH (or MONGOMS_SYSTEM_BINARY), else mongodb-memory-server downloads one.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { pino } from 'pino';
import { createApplication } from '../../backend/src/app.js';
import { applyGlobalMongooseSettings } from '../../backend/src/db/connection.js';
import { syncAllIndexes } from '../../backend/src/models/index.js';
import { createApprovedArea, createStation, testConfig } from '../../backend/tests/helpers/factories.js';
import { ApiClient, type StoredSession } from '../src/api/client';
import { createEndpoints } from '../src/api/endpoints';
import { ApiError, errorMessageKey } from '../src/api/errors';

function systemMongod(): string | undefined {
  if (process.env.MONGOMS_SYSTEM_BINARY) return process.env.MONGOMS_SYSTEM_BINARY;
  try {
    return execFileSync('which', ['mongod'], { encoding: 'utf8' }).trim() || undefined;
  } catch {
    return undefined;
  }
}

const results: string[] = [];
async function step(name: string, fn: () => Promise<void>) {
  await fn();
  results.push(`  ✓ ${name}`);
}

async function expectApiError(promise: Promise<unknown>, code: string): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof ApiError, `expected ApiError ${code}, got ${String(error)}`);
    assert.equal(error.code, code);
    return error;
  }
  throw new assert.AssertionError({ message: `expected ${code}, but the request succeeded` });
}

async function main() {
  const binary = systemMongod();
  const mongo = await MongoMemoryServer.create(binary ? { binary: { systemBinary: binary } } : {});
  applyGlobalMongooseSettings();
  await mongoose.connect(mongo.getUri(), { dbName: 'safealert_mobile_contract', autoIndex: false });
  await syncAllIndexes();

  const serverErrors: string[] = [];
  const logger = pino({ level: 'error' }, { write: (line: string) => void serverErrors.push(line) });
  const { app } = createApplication({ config: testConfig(), logger, checkDatabase: async () => true });
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;

  let saved: StoredSession | null = null;
  let clock = Date.now();
  let expired = 0;
  const client = new ApiClient({
    baseUrl,
    store: { load: async () => saved, save: async (s) => void (saved = s), clear: async () => void (saved = null) },
    now: () => clock,
    onSessionExpired: () => void (expired += 1),
  });
  const api = createEndpoints(client);
  const phone = '9841000001';
  const password = 'contract-pass-123';

  try {
    await createStation({ location: { type: 'Point', coordinates: [85.32, 27.7] } });
    const { area } = await createApprovedArea({ title: 'Contract flood zone' });

    let pseudonym = '';
    await step('register (strict body accepted, phone normalised, tokens + profile parsed)', async () => {
      const result = await api.auth.register({ displayName: 'Contract Citizen', phone: `+977${phone}`, password, language: 'en' });
      await client.setTokens(result.tokens);
      assert.equal(result.user.phone, `+977${phone}`);
      assert.ok(result.user.pseudonym);
      pseudonym = result.user.pseudonym;
    });

    await step('profile: read, change language, register this device', async () => {
      assert.equal((await api.profile.me()).displayName, 'Contract Citizen');
      assert.equal((await api.profile.update({ language: 'ne' })).language, 'ne');
      await api.profile.registerDevice({
        installationId: 'contract-install-1',
        platform: 'android',
        fcmToken: 'contract-fcm-token-0123456789',
        appVersion: '0.1.0',
        osVersion: '35',
        locale: 'ne',
        permissions: { notifications: 'denied', location: 'when_in_use' },
      });
    });

    let disasterId = '';
    await step('disaster report: GPS location accepted; same Idempotency-Key replays, no duplicate', async () => {
      const body = {
        category: 'flood' as const,
        description: 'Contract test: river over the road',
        selfSeverity: 'high' as const,
        location: { latitude: 27.7172, longitude: 85.324, source: 'gps' as const, accuracyMeters: 8.3, address: 'Near the bridge' },
        media: [{ kind: 'image' as const, publicId: 'safealert/contract', secureUrl: 'https://res.cloudinary.com/demo/image/upload/contract.jpg', format: 'jpg', bytes: 1234 }],
      };
      const first = await api.reports.createDisaster(body, 'contract-key-1');
      const again = await api.reports.createDisaster(body, 'contract-key-1');
      assert.equal(first.replayed, false);
      assert.equal(again.replayed, true);
      assert.equal(again.report.id, first.report.id);
      assert.equal(first.report.locationSource, 'gps');
      assert.deepEqual(first.report.incidentLocation.coordinates, [85.324, 27.7172]);
      disasterId = first.report.id;
    });

    await step('police report: manual pin, routed to a station, case number returned', async () => {
      const { report } = await api.reports.createPolice(
        { category: 'assault', description: 'Contract: robbery', location: { latitude: 27.705, longitude: 85.318, source: 'manual' }, media: [] },
        'contract-key-2',
      );
      assert.match(report.caseNumber, /\S/);
      assert.equal(report.locationSource, 'manual');
      assert.equal(report.accuracyMeters, undefined);
    });

    await step('history and detail parse; responses contain no personal details', async () => {
      const disasters = await api.reports.listDisaster();
      const police = await api.reports.listPolice();
      assert.equal(disasters.items.length, 1);
      assert.equal(police.items.length, 1);
      const detail = await api.reports.getDisaster(disasterId);
      assert.ok((detail.timeline ?? []).length >= 1, 'detail has a timeline');
      const raw = JSON.stringify([disasters, police, detail]);
      for (const secret of [phone, 'Contract Citizen', pseudonym]) assert.ok(!raw.includes(secret), `report responses must not contain "${secret}"`);
    });

    await step('respond is refused when no information was requested; cancel works once', async () => {
      const respond = await expectApiError(api.reports.respondDisaster(disasterId, 'More details here'), 'NO_INFORMATION_REQUESTED');
      assert.equal(errorMessageKey(respond), 'errors.noInformationRequested');
      assert.equal((await api.reports.cancelDisaster(disasterId)).status, 'cancelled');
      await expectApiError(api.reports.cancelDisaster(disasterId), 'REPORT_NOT_CANCELLABLE');
    });

    await step('notifications: list, unread count, mark all read', async () => {
      const page = await api.notifications.list();
      assert.ok(Array.isArray(page.items));
      assert.equal(typeof (await api.notifications.unreadCount()), 'number');
      await api.notifications.markAllRead();
      assert.equal(await api.notifications.unreadCount(), 0);
    });

    await step('active zones are served anonymously, filtered by position', async () => {
      const near = await api.zones.active({ lat: 27.7, lng: 85.32 });
      assert.ok(near.items.some((z) => z.id === String(area._id)));
      const far = await api.zones.active({ lat: 28.2, lng: 83.98 });
      assert.ok(!far.items.some((z) => z.id === String(area._id)));
      assert.equal((await api.zones.get(String(area._id))).title, 'Contract flood zone');
    });

    await step('access token expiry: proactive refresh rotates the single-use refresh token', async () => {
      const before = saved!.refreshToken;
      clock += 16 * 60_000; // past the 15-minute access token
      await api.profile.me();
      assert.notEqual(saved!.refreshToken, before);
      assert.equal(expired, 0);
    });

    await step('change password: wrong current password maps to its own message', async () => {
      const error = await expectApiError(api.auth.changePassword('wrong-current-1', 'another-pass-123'), 'VALIDATION_FAILED');
      assert.equal(errorMessageKey(error), 'errors.currentPasswordIncorrect');
    });

    await step('logout ends the session; sign in again with the bare Nepali number', async () => {
      await api.auth.logout('contract-install-1');
      await client.clearSession();
      await expectApiError(api.profile.me(), 'AUTH_REQUIRED');
      const wrong = await expectApiError(api.auth.login(phone, 'not-the-password'), 'AUTH_INVALID_CREDENTIALS');
      assert.equal(errorMessageKey(wrong), 'errors.invalidCredentials');
      const result = await api.auth.login(phone, password);
      await client.setTokens(result.tokens);
      assert.equal((await api.profile.me()).language, 'ne');
    });

    assert.deepEqual(serverErrors, [], `the server logged errors:\n${serverErrors.join('\n')}`);
    console.log(`Mobile ↔ backend contract\n${results.join('\n')}\n${results.length} checks passed`);
  } finally {
    server.close();
    await mongoose.connection.db?.dropDatabase();
    await mongoose.disconnect();
    await mongo.stop();
  }
}

main().catch((error: unknown) => {
  console.log(results.join('\n'));
  console.error(error);
  process.exit(1);
});
