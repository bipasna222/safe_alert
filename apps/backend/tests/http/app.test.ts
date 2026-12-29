import { pino } from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { testConfig } from '../helpers/factories.js';

const logger = pino({ level: 'silent' });
const appWith = (options: { dbUp?: boolean; rateMax?: number } = {}) =>
  createApp({
    // A 1 kB body limit keeps the "payload too large" test small.
    config: testConfig({
      http: { bodyLimit: '1kb' },
      ...(options.rateMax ? { rateLimit: { max: options.rateMax } } : {}),
    }),
    logger,
    checkDatabase: async () => options.dbUp ?? true,
  });

describe('health', () => {
  it('liveness answers 200 in the success envelope', async () => {
    const res = await request(appWith()).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, data: { status: 'ok' } });
  });

  it('readiness is 200 when the database answers and 503 when it does not', async () => {
    expect((await request(appWith({ dbUp: true })).get('/api/v1/health/ready')).status).toBe(200);
    const down = await request(appWith({ dbUp: false })).get('/api/v1/health/ready');
    expect(down.status).toBe(503);
    expect(down.body.error.code).toBe('NOT_READY');
  });
});

describe('error envelope', () => {
  it('returns 404 ROUTE_NOT_FOUND with the request id', async () => {
    const res = await request(appWith()).get('/api/v1/nope');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      success: false,
      error: {
        code: 'ROUTE_NOT_FOUND',
        message: 'Route not found: GET /api/v1/nope',
        requestId: res.headers['x-request-id'],
      },
    });
  });

  it('rejects malformed JSON with 400 INVALID_JSON', async () => {
    const res = await request(appWith())
      .post('/api/v1/zones/active')
      .set('Content-Type', 'application/json')
      .send('{"bad"');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('rejects oversized bodies with 413', async () => {
    const res = await request(appWith())
      .post('/api/v1/zones/active')
      .send({ blob: 'x'.repeat(5000) });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('request id', () => {
  it('generates one when absent and echoes a safe incoming one', async () => {
    const generated = await request(appWith()).get('/api/v1/health');
    expect(generated.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    const echoed = await request(appWith())
      .get('/api/v1/health')
      .set('X-Request-Id', 'trace-abc-12345');
    expect(echoed.headers['x-request-id']).toBe('trace-abc-12345');
  });

  it('replaces an unsafe incoming id', async () => {
    const res = await request(appWith())
      .get('/api/v1/health')
      .set('X-Request-Id', 'bad id with spaces <script>');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('security headers and CORS', () => {
  it('sets helmet headers and hides the framework', async () => {
    const res = await request(appWith()).get('/api/v1/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('allows listed dashboard origins only', async () => {
    const allowed = await request(appWith())
      .get('/api/v1/health')
      .set('Origin', 'https://police.example.test');
    expect(allowed.headers['access-control-allow-origin']).toBe('https://police.example.test');
    const denied = await request(appWith())
      .get('/api/v1/health')
      .set('Origin', 'https://evil.example');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('rate limiting', () => {
  it('returns 429 RATE_LIMITED past the limit but never throttles health probes', async () => {
    const app = appWith({ rateMax: 2 });
    await request(app).get('/api/v1/zones/x');
    await request(app).get('/api/v1/zones/x');
    const limited = await request(app).get('/api/v1/zones/x');
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    expect((await request(app).get('/api/v1/health')).status).toBe(200);
  });
});
