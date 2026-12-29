import { z } from 'zod';
import { createFakeFetch, fail, memoryStore, ok } from '@/test/fakeFetch';
import { tokens } from '@/test/fixtures';
import { ApiClient, buildQuery, type StoredSession } from './client';
import { ApiError, NetworkError, TimeoutError } from './errors';

const BASE = 'https://api.test/api/v1';
const NOW = 1_800_000_000_000;
const item = z.object({ id: z.string() });

function setup(session: StoredSession | null = { accessToken: 'access-0', refreshToken: 'refresh-0', accessExpiresAt: NOW + 600_000 }) {
  const fake = createFakeFetch(BASE);
  const store = memoryStore<StoredSession>(session);
  const onSessionExpired = jest.fn();
  const sleep = jest.fn(() => Promise.resolve());
  const client = new ApiClient({ baseUrl: BASE, store, fetch: fake.fetch, now: () => NOW, onSessionExpired, sleep });
  return { client, fake, store, onSessionExpired, sleep };
}

describe('ApiClient', () => {
  it('unwraps the envelope, validates the body and sends the bearer token', async () => {
    const { client, fake } = setup();
    fake.on('GET', '/things/1', ok({ id: '1', extra: true }, { note: 'm' }));
    const response = await client.request('/things/1', { schema: item });
    expect(response.data).toEqual({ id: '1' });
    expect(response.meta).toEqual({ note: 'm' });
    expect(fake.calls[0]!.headers.Authorization).toBe('Bearer access-0');
  });

  it('turns an error envelope into an ApiError with code, details and request id', async () => {
    const { client, fake } = setup();
    fake.on('POST', '/things', fail(422, 'VALIDATION_FAILED', [{ path: ['name'], code: 'too_small' }]));
    const error = await client.request('/things', { method: 'POST', body: {}, schema: item }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 422, code: 'VALIDATION_FAILED', requestId: 'req-1' });
  });

  it('reports a non-envelope gateway page as SERVER_ERROR and a wrong shape as BAD_RESPONSE', async () => {
    const { client, fake } = setup();
    fake.on('GET', '/gateway', { status: 502, raw: '<html>Bad gateway</html>' });
    fake.on('GET', '/shape', ok({ notAnId: 1 }));
    await expect(client.request('/gateway', { schema: item })).rejects.toMatchObject({ code: 'SERVER_ERROR', status: 502 });
    await expect(client.request('/shape', { schema: item })).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
  });

  it('does not call the network without a session for an authenticated request', async () => {
    const { client, fake } = setup(null);
    await expect(client.request('/me', { schema: item })).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
    expect(fake.calls).toHaveLength(0);
  });

  it('omits the token for public endpoints', async () => {
    const { client, fake } = setup();
    fake.on('GET', '/zones/active', ok([]));
    await client.request('/zones/active', { schema: z.array(item), auth: false });
    expect(fake.calls[0]!.headers.Authorization).toBeUndefined();
  });

  describe('token refresh', () => {
    it('refreshes once on an expired token and retries with the new one', async () => {
      const { client, fake, store } = setup();
      fake.on('GET', '/me', fail(401, 'AUTH_TOKEN_EXPIRED'), ok({ id: 'me' }));
      fake.on('POST', '/auth/refresh', ok(tokens(1)));
      await expect(client.request('/me', { schema: item })).resolves.toMatchObject({ data: { id: 'me' } });
      expect(fake.callsTo('POST', '/auth/refresh')[0]!.body).toEqual({ refreshToken: 'refresh-0' });
      expect(fake.calls.at(-1)!.headers.Authorization).toBe('Bearer access-1');
      expect(store.current).toMatchObject({ accessToken: 'access-1', refreshToken: 'refresh-1', accessExpiresAt: NOW + 900_000 });
    });

    it('shares ONE refresh between concurrent requests (refresh tokens are single-use)', async () => {
      const { client, fake } = setup();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      fake.on('GET', '/a', fail(401, 'AUTH_TOKEN_EXPIRED'), ok({ id: 'a' }));
      fake.on('GET', '/b', fail(401, 'AUTH_TOKEN_EXPIRED'), ok({ id: 'b' }));
      fake.on('GET', '/c', fail(401, 'AUTH_TOKEN_EXPIRED'), ok({ id: 'c' }));
      fake.on('POST', '/auth/refresh', async () => {
        await gate;
        return ok(tokens(1));
      });
      const all = Promise.all(['/a', '/b', '/c'].map((path) => client.request(path, { schema: item })));
      await new Promise((resolve) => setTimeout(resolve, 10));
      release();
      const results = await all;
      expect(results.map((r) => r.data.id)).toEqual(['a', 'b', 'c']);
      expect(fake.callsTo('POST', '/auth/refresh')).toHaveLength(1);
    });

    it('a request that started with an already-rotated token reuses the new session instead of refreshing again', async () => {
      const { client, fake } = setup();
      fake.on('GET', '/first', fail(401, 'AUTH_TOKEN_EXPIRED'), ok({ id: 'first' }));
      fake.on('POST', '/auth/refresh', ok(tokens(1)));
      // `/slow` is sent with access-0 but its 401 arrives after the refresh has finished.
      let releaseSlow!: () => void;
      const slowGate = new Promise<void>((resolve) => (releaseSlow = resolve));
      fake.on(
        'GET',
        '/slow',
        async () => {
          await slowGate;
          return fail(401, 'AUTH_TOKEN_EXPIRED');
        },
        ok({ id: 'slow' }),
      );
      const slow = client.request('/slow', { schema: item });
      await client.request('/first', { schema: item });
      releaseSlow();
      await expect(slow).resolves.toMatchObject({ data: { id: 'slow' } });
      expect(fake.callsTo('POST', '/auth/refresh')).toHaveLength(1);
      expect(fake.calls.at(-1)!.headers.Authorization).toBe('Bearer access-1');
    });

    it('refreshes proactively when the access token is about to expire', async () => {
      const { client, fake } = setup({ accessToken: 'access-0', refreshToken: 'refresh-0', accessExpiresAt: NOW + 10_000 });
      fake.on('POST', '/auth/refresh', ok(tokens(1)));
      fake.on('GET', '/me', ok({ id: 'me' }));
      await client.request('/me', { schema: item });
      expect(fake.calls.map((c) => c.path)).toEqual(['/auth/refresh', '/me']);
      expect(fake.calls[1]!.headers.Authorization).toBe('Bearer access-1');
    });

    it('ends the session without refreshing when the server says it was revoked', async () => {
      const { client, fake, store, onSessionExpired } = setup();
      fake.on('GET', '/me', fail(401, 'AUTH_SESSION_REVOKED'));
      await expect(client.request('/me', { schema: item })).rejects.toMatchObject({ code: 'AUTH_SESSION_REVOKED' });
      expect(fake.callsTo('POST', '/auth/refresh')).toHaveLength(0);
      expect(store.current).toBeNull();
      expect(onSessionExpired).toHaveBeenCalledTimes(1);
    });

    it('ends the session when the refresh token is rejected', async () => {
      const { client, fake, store, onSessionExpired } = setup();
      fake.on('GET', '/me', fail(401, 'AUTH_TOKEN_EXPIRED'));
      fake.on('POST', '/auth/refresh', fail(401, 'AUTH_REFRESH_INVALID'));
      await expect(client.request('/me', { schema: item })).rejects.toMatchObject({ code: 'AUTH_TOKEN_EXPIRED' });
      expect(store.current).toBeNull();
      expect(onSessionExpired).toHaveBeenCalledTimes(1);
    });

    it('keeps the session when refresh fails for a temporary reason (server error)', async () => {
      const { client, fake, store, onSessionExpired } = setup();
      fake.on('GET', '/me', fail(401, 'AUTH_TOKEN_EXPIRED'));
      fake.on('POST', '/auth/refresh', fail(503, 'SERVICE_UNAVAILABLE'));
      await expect(client.request('/me', { schema: item })).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
      expect(store.current).not.toBeNull();
      expect(onSessionExpired).not.toHaveBeenCalled();
    });

    it('signs out if the retried request is still unauthorised after a successful refresh', async () => {
      const { client, fake, onSessionExpired } = setup();
      fake.on('GET', '/me', fail(401, 'AUTH_TOKEN_EXPIRED'), fail(401, 'AUTH_TOKEN_INVALID'));
      fake.on('POST', '/auth/refresh', ok(tokens(1)));
      await expect(client.request('/me', { schema: item })).rejects.toMatchObject({ code: 'AUTH_TOKEN_INVALID' });
      expect(fake.callsTo('POST', '/auth/refresh')).toHaveLength(1);
      expect(onSessionExpired).toHaveBeenCalledTimes(1);
    });

    it('never brings back a session that was cleared while a refresh was in flight', async () => {
      const { client, fake, store } = setup();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      fake.on('GET', '/me', fail(401, 'AUTH_TOKEN_EXPIRED'));
      fake.on('POST', '/auth/refresh', async () => {
        await gate;
        return ok(tokens(1));
      });
      const pending = client.request('/me', { schema: item }).catch((e: unknown) => e);
      await new Promise((resolve) => setTimeout(resolve, 10));
      await client.clearSession(); // the person signs out
      release(); // ...then the old refresh answers
      await expect(pending).resolves.toMatchObject({ code: 'AUTH_TOKEN_EXPIRED' });
      expect(store.current).toBeNull();
      await expect(client.getSession()).resolves.toBeNull();
      expect(fake.callsTo('GET', '/me')).toHaveLength(1); // not retried with the discarded tokens
    });
  });

  describe('network failures', () => {
    it('retries only network failures, with backoff, up to the allowed attempts', async () => {
      const { client, fake, sleep } = setup();
      fake.on('GET', '/list', new TypeError('Network request failed'), new TypeError('Network request failed'), ok({ id: 'x' }));
      await expect(client.request('/list', { schema: item, retries: 2 })).resolves.toMatchObject({ data: { id: 'x' } });
      expect(fake.calls).toHaveLength(3);
      expect(sleep.mock.calls).toEqual([[600], [1200]]);
    });

    it('gives up after the retries and reports a NetworkError', async () => {
      const { client, fake } = setup();
      fake.on('GET', '/list', new TypeError('Network request failed'));
      await expect(client.request('/list', { schema: item, retries: 1 })).rejects.toBeInstanceOf(NetworkError);
      expect(fake.calls).toHaveLength(2);
    });

    it('never retries an HTTP answer (a 500 might have been processed)', async () => {
      const { client, fake } = setup();
      fake.on('POST', '/write', fail(500, 'INTERNAL_ERROR'));
      await expect(client.request('/write', { method: 'POST', body: {}, schema: item, retries: 3 })).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
      expect(fake.calls).toHaveLength(1);
    });

    it('times out slow requests', async () => {
      const { client, fake } = setup();
      fake.on('GET', '/slow', (call) => new Promise(() => void call));
      // The fake ignores the abort signal, so make the fetch reject when aborted.
      const realFetch = fake.fetch;
      const abortable = ((input: string, init: RequestInit) =>
        new Promise((resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          void realFetch(input, init).then(resolve, reject);
        })) as unknown as typeof fetch;
      const timed = new ApiClient({ baseUrl: BASE, store: memoryStore<StoredSession>(null), fetch: abortable, defaultTimeoutMs: 20 });
      await expect(timed.request('/slow', { schema: item, auth: false })).rejects.toBeInstanceOf(TimeoutError);
      void client;
    });
  });
});

describe('buildQuery', () => {
  it('encodes values and skips empty ones', () => {
    expect(buildQuery({ a: 'x y', b: 2, c: undefined, d: null, e: '', f: false })).toBe('?a=x%20y&b=2&f=false');
    expect(buildQuery({})).toBe('');
    expect(buildQuery(undefined)).toBe('');
  });
});
