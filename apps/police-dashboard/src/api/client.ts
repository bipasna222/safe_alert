/**
 * HTTP client for the SafeAlert API.
 *
 * Security model:
 *  - the ACCESS token lives only in this module's memory (never localStorage/sessionStorage), so
 *    it is gone on reload and cannot be read by other tabs;
 *  - the REFRESH token is an HttpOnly cookie the browser sends only to /api/v1/auth, so page
 *    scripts (including injected ones) can never read it; restoring a session after reload goes
 *    through `refreshSession()`;
 *  - refreshing is single-flight: concurrent 401s share ONE refresh call, because the server
 *    treats a replayed refresh token as theft and ends the session.
 */

const BASE = (import.meta.env.VITE_API_URL as string | undefined) || '/api/v1';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
    public readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
  /** Field-level problems the server reported, flattened for display. */
  get issues(): string[] {
    if (!Array.isArray(this.details)) return [];
    return this.details.map((d: { path?: string; message?: string }) => [d.path, d.message].filter(Boolean).join(': ')).filter(Boolean);
  }
}

let accessToken: string | null = null;
let onSessionLost: (() => void) | null = null;
let refreshInFlight: Promise<boolean> | null = null;

export const setAccessToken = (token: string | null): void => {
  accessToken = token;
};
export const hasAccessToken = (): boolean => accessToken !== null;
export const setSessionLostHandler = (handler: (() => void) | null): void => {
  onSessionLost = handler;
};

interface Envelope<T> {
  success: boolean;
  data: T;
  meta?: PageMeta;
  error?: { code: string; message: string; details?: unknown; requestId?: string };
}

export interface PageMeta {
  limit: number;
  count: number;
  hasMore: boolean;
  nextCursor: string | null;
  sortBy: string;
  order: 'asc' | 'desc';
  total?: number;
}

export interface Result<T> {
  data: T;
  meta?: PageMeta;
}

type Query = Record<string, string | number | boolean | undefined | null>;

function buildUrl(path: string, query?: Query): string {
  const url = `${BASE}${path}`;
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `${url}?${text}` : url;
}

async function send<T>(method: string, path: string, options: { body?: unknown; query?: Query; auth: boolean; signal?: AbortSignal | undefined }): Promise<{ status: number; envelope: Envelope<T> }> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.auth && accessToken) headers.Authorization = `Bearer ${accessToken}`;
  let response: Response;
  try {
    response = await fetch(buildUrl(path, options.query), {
      method,
      headers,
      credentials: 'include',
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch (error) {
    if ((error as { name?: string }).name === 'AbortError') throw error;
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server. Check your connection and try again.');
  }
  let envelope: Envelope<T>;
  try {
    envelope = (await response.json()) as Envelope<T>;
  } catch {
    throw new ApiError(response.status, 'BAD_RESPONSE', `The server returned an unreadable response (${response.status}).`);
  }
  return { status: response.status, envelope };
}

/** Exchanges the HttpOnly refresh cookie for a new access token. Resolves false if there is no valid session. */
export function refreshSession(): Promise<boolean> {
  refreshInFlight ??= (async () => {
    try {
      const response = await fetch(buildUrl('/auth/refresh'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-SafeAlert-Client': 'dashboard' },
        body: '{}',
      });
      const envelope = (await response.json()) as Envelope<{ accessToken: string }>;
      if (!envelope.success) return false;
      accessToken = envelope.data.accessToken;
      return true;
    } catch {
      return false;
    } finally {
      setTimeout(() => (refreshInFlight = null), 0);
    }
  })();
  return refreshInFlight;
}

export async function request<T>(method: string, path: string, options: { body?: unknown; query?: Query; auth?: boolean; signal?: AbortSignal } = {}): Promise<Result<T>> {
  const auth = options.auth ?? true;
  let { status, envelope } = await send<T>(method, path, { ...options, auth });

  // An expired access token: refresh once (shared with any concurrent calls) and retry.
  if (auth && status === 401 && envelope.error && ['AUTH_TOKEN_EXPIRED', 'AUTH_REQUIRED'].includes(envelope.error.code)) {
    if (await refreshSession()) ({ status, envelope } = await send<T>(method, path, { ...options, auth }));
    else {
      accessToken = null;
      onSessionLost?.();
    }
  }
  if (auth && status === 401 && envelope.error?.code === 'AUTH_SESSION_REVOKED') {
    accessToken = null;
    onSessionLost?.();
  }
  if (!envelope.success) {
    const e = envelope.error;
    throw new ApiError(status, e?.code ?? 'UNKNOWN', e?.message ?? 'Something went wrong', e?.details, e?.requestId);
  }
  return { data: envelope.data, ...(envelope.meta ? { meta: envelope.meta } : {}) };
}

export const api = {
  get: <T>(path: string, query?: Query, signal?: AbortSignal) => request<T>('GET', path, { ...(query ? { query } : {}), ...(signal ? { signal } : {}) }),
  post: <T>(path: string, body: unknown = {}) => request<T>('POST', path, { body }),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, { body }),
  delete: <T>(path: string) => request<T>('DELETE', path),
};
