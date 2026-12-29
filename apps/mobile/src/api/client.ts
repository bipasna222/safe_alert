import type { z } from 'zod';
import { ApiError, NetworkError, TimeoutError } from './errors';
import type { TokenPair } from './schemas';

/**
 * HTTP client for the SafeAlert API.
 *
 * Responsibilities:
 *  - the response envelope (`{ success, data, meta }` / `{ success:false, error }`);
 *  - bearer tokens, with a *single-flight* refresh. Refresh tokens are single-use and the
 *    server revokes the whole session if an old one is presented again (token-theft
 *    detection), so two requests must never refresh with the same token;
 *  - timeouts, and retries for network failures only (never for an HTTP answer);
 *  - runtime validation of every response body.
 *
 * No React Native imports: the same code runs under Node in the backend contract test.
 */

export interface StoredSession {
  accessToken: string;
  refreshToken: string;
  /** Epoch ms when the access token expires. */
  accessExpiresAt: number;
}

export interface SessionStore {
  load(): Promise<StoredSession | null>;
  save(session: StoredSession): Promise<void>;
  clear(): Promise<void>;
}

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
export type QueryValue = string | number | boolean | undefined | null;

export interface RequestOptions<S extends z.ZodType> {
  method?: HttpMethod;
  query?: Record<string, QueryValue>;
  body?: unknown;
  headers?: Record<string, string>;
  /** Send the bearer token (default true). */
  auth?: boolean;
  schema: S;
  timeoutMs?: number;
  /**
   * Extra attempts after a *network* failure. Only for requests that are safe to repeat:
   * reads, and writes protected by an `Idempotency-Key`.
   */
  retries?: number;
  signal?: AbortSignal;
}

export interface ApiResponse<T> {
  data: T;
  meta: unknown;
  status: number;
  headers: { get(name: string): string | null };
}

export interface ApiClientOptions {
  baseUrl: string;
  store: SessionStore;
  fetch?: typeof fetch;
  now?: () => number;
  defaultTimeoutMs?: number;
  /** Called once when the session can no longer be used (revoked, refresh rejected). */
  onSessionExpired?: () => void;
  sleep?: (ms: number) => Promise<void>;
}

/** Refresh this long before the access token actually expires, to absorb clock skew. */
const REFRESH_MARGIN_MS = 30_000;

export function sessionFromTokens(tokens: TokenPair, now: number): StoredSession {
  return {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    accessExpiresAt: now + tokens.expiresIn * 1000,
  };
}

export function buildQuery(query: Record<string, QueryValue> | undefined): string {
  if (!query) return '';
  const parts = Object.entries(query)
    .filter((entry): entry is [string, string | number | boolean] => entry[1] !== undefined && entry[1] !== null && entry[1] !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

interface Envelope {
  success?: unknown;
  data?: unknown;
  meta?: unknown;
  error?: { code?: unknown; message?: unknown; details?: unknown; requestId?: unknown };
}

export class ApiClient {
  private session: StoredSession | null | undefined;
  private refreshing: Promise<StoredSession | null> | null = null;
  /** Bumped on every sign-in and sign-out, so a refresh answer from before it is discarded. */
  private generation = 0;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: ApiClientOptions) {
    this.fetchImpl = options.fetch ?? ((...args) => fetch(...args));
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  get baseUrl(): string {
    return this.options.baseUrl;
  }

  async getSession(): Promise<StoredSession | null> {
    if (this.session === undefined) this.session = await this.options.store.load();
    return this.session;
  }

  async setTokens(tokens: TokenPair): Promise<void> {
    this.generation += 1;
    this.refreshing = null;
    const session = sessionFromTokens(tokens, this.now());
    this.session = session;
    await this.options.store.save(session);
  }

  async clearSession(): Promise<void> {
    this.generation += 1;
    this.session = null;
    this.refreshing = null;
    await this.options.store.clear();
  }

  async request<S extends z.ZodType>(path: string, options: RequestOptions<S>): Promise<ApiResponse<z.output<S>>> {
    const retries = options.retries ?? 0;
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.send(path, options, false);
      } catch (error) {
        if (!(error instanceof NetworkError) || attempt >= retries || options.signal?.aborted) throw error;
        await this.sleep(Math.min(8000, 600 * 2 ** attempt));
      }
    }
  }

  private async send<S extends z.ZodType>(
    path: string,
    options: RequestOptions<S>,
    afterRefresh: boolean,
  ): Promise<ApiResponse<z.output<S>>> {
    const useAuth = options.auth !== false;
    const headers: Record<string, string> = { Accept: 'application/json', ...options.headers };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';

    let session: StoredSession | null = null;
    if (useAuth) {
      session = await this.usableSession();
      if (!session) throw new ApiError(401, 'AUTH_REQUIRED', 'Not signed in');
      headers.Authorization = `Bearer ${session.accessToken}`;
    }

    const response = await this.fetchWithTimeout(`${this.options.baseUrl}${path}${buildQuery(options.query)}`, {
      method: options.method ?? 'GET',
      headers,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    }, options.timeoutMs ?? this.options.defaultTimeoutMs ?? 20_000, options.signal);

    const envelope = await readEnvelope(response);

    if (!response.ok || envelope?.success !== true) {
      const error = toApiError(response.status, envelope);
      if (useAuth && session && response.status === 401) {
        if (error.code === 'AUTH_SESSION_REVOKED' || afterRefresh) {
          await this.expire();
          throw error;
        }
        const renewed = await this.refresh(session);
        if (renewed) return this.send(path, options, true);
      }
      throw error;
    }

    const parsed = options.schema.safeParse(envelope.data);
    if (!parsed.success) {
      throw new ApiError(response.status, 'BAD_RESPONSE', `Unexpected response from ${path}`, parsed.error.issues);
    }
    return { data: parsed.data, meta: envelope.meta, status: response.status, headers: response.headers };
  }

  /** The current session, refreshed first if the access token is about to expire. */
  private async usableSession(): Promise<StoredSession | null> {
    const session = await this.getSession();
    if (!session) return null;
    if (session.accessExpiresAt - REFRESH_MARGIN_MS > this.now()) return session;
    try {
      return (await this.refresh(session)) ?? null;
    } catch (error) {
      // Offline: try the old token anyway; the server will answer 401 if it really expired.
      if (error instanceof NetworkError) return session;
      throw error;
    }
  }

  /**
   * Exchanges the refresh token. Concurrent callers share one in-flight request, and a caller
   * holding an already-rotated token just picks up the new session instead of re-using the old
   * refresh token (which the server would treat as theft and revoke everything).
   */
  private refresh(stale: StoredSession): Promise<StoredSession | null> {
    // Signed out (or expired) meanwhile: never resurrect the session with a stale token.
    if (this.session === null) return Promise.resolve(null);
    if (this.session && this.session.accessToken !== stale.accessToken) return Promise.resolve(this.session);
    if (!this.refreshing) {
      const inFlight: Promise<StoredSession | null> = this.doRefresh(stale.refreshToken).finally(() => {
        if (this.refreshing === inFlight) this.refreshing = null;
      });
      this.refreshing = inFlight;
    }
    return this.refreshing;
  }

  private async doRefresh(refreshToken: string): Promise<StoredSession | null> {
    const generation = this.generation;
    const response = await this.fetchWithTimeout(`${this.options.baseUrl}/auth/refresh`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    }, this.options.defaultTimeoutMs ?? 20_000);
    const envelope = await readEnvelope(response);
    // Signed out (or in as someone else) while this was in flight: the answer is stale.
    // Saving it would undo the sign-out; expiring would end the new session.
    if (generation !== this.generation) return null;
    if (response.ok && envelope?.success === true) {
      const data = envelope.data as Partial<TokenPair> | undefined;
      if (data && typeof data.accessToken === 'string' && typeof data.refreshToken === 'string' && typeof data.expiresIn === 'number') {
        const session = sessionFromTokens(data as TokenPair, this.now());
        this.session = session;
        await this.options.store.save(session);
        return session;
      }
    }
    if (response.status === 401 || response.status === 400) {
      await this.expire();
      return null;
    }
    // 429/5xx: the session may still be fine; surface the error without signing out.
    throw toApiError(response.status, envelope);
  }

  private async expire(): Promise<void> {
    const hadSession = this.session !== null;
    await this.clearSession();
    if (hadSession) this.options.onSessionExpired?.();
  }

  private async fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number, external?: AbortSignal): Promise<Response> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onExternalAbort = () => controller.abort();
    external?.addEventListener('abort', onExternalAbort);
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal });
    } catch (error) {
      if (timedOut) throw new TimeoutError();
      if (external?.aborted) throw error;
      throw new NetworkError(error instanceof Error ? error.message : 'Network request failed', { cause: error });
    } finally {
      clearTimeout(timer);
      external?.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function readEnvelope(response: Response): Promise<Envelope | null> {
  try {
    const text = await response.text();
    if (!text) return null;
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function toApiError(status: number, envelope: Envelope | null): ApiError {
  const error = envelope?.error;
  if (error && typeof error.code === 'string') {
    return new ApiError(
      status,
      error.code,
      typeof error.message === 'string' ? error.message : error.code,
      error.details,
      typeof error.requestId === 'string' ? error.requestId : undefined,
    );
  }
  // Not our envelope: a proxy/gateway page, or an empty body.
  return new ApiError(status, status >= 500 ? 'SERVER_ERROR' : 'BAD_RESPONSE', `HTTP ${status}`);
}
