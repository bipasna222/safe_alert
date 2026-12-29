/**
 * A scripted `fetch` for client tests: each route answers from a queue (or a function), and
 * every call is recorded so tests can assert on headers, bodies and call counts.
 */

export interface RecordedCall {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
}

type Reply = { status?: number; body?: unknown; headers?: Record<string, string>; raw?: string } | Error;
type Handler = Reply | ((call: RecordedCall) => Reply | Promise<Reply>);

export const ok = (data: unknown, meta?: unknown, headers?: Record<string, string>): Reply => ({
  status: 200,
  body: { success: true, data, ...(meta !== undefined ? { meta } : {}) },
  ...(headers ? { headers } : {}),
});
export const fail = (status: number, code: string, details?: unknown): Reply => ({
  status,
  body: { success: false, error: { code, message: code, ...(details !== undefined ? { details } : {}), requestId: 'req-1' } },
});

export function createFakeFetch(baseUrl: string) {
  const routes = new Map<string, Handler[]>();
  const calls: RecordedCall[] = [];

  /** Queue more answers for a route (used in order; the last one repeats). */
  const on = (method: string, path: string, ...handlers: Handler[]) => {
    const key = `${method} ${path}`;
    routes.set(key, [...(routes.get(key) ?? []), ...handlers]);
  };
  /** Replace a route's answers. */
  const set = (method: string, path: string, ...handlers: Handler[]) => {
    routes.set(`${method} ${path}`, handlers);
  };

  const fetchImpl = jest.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const path = url.slice(baseUrl.length);
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const call: RecordedCall = { method, path, headers, body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined };
    calls.push(call);

    const key = `${method} ${path.split('?')[0]}`;
    const queue = routes.get(key);
    if (!queue || queue.length === 0) throw new Error(`Unexpected request: ${key}`);
    // The last handler is sticky; earlier ones are used once each.
    const handler = queue.length > 1 ? queue.shift()! : queue[0]!;
    const reply = typeof handler === 'function' ? await handler(call) : handler;
    if (reply instanceof Error) throw reply;

    const text = reply.raw ?? (reply.body === undefined ? '' : JSON.stringify(reply.body));
    return new Response(text, { status: reply.status ?? 200, headers: reply.headers });
  });

  return { fetch: fetchImpl as unknown as typeof fetch, on, set, calls, callsTo: (method: string, path: string) => calls.filter((c) => c.method === method && c.path.split('?')[0] === path) };
}

export function memoryStore<T>(initial: T | null = null) {
  let value = initial;
  return {
    load: jest.fn(() => Promise.resolve(value)),
    save: jest.fn((next: T) => {
      value = next;
      return Promise.resolve();
    }),
    clear: jest.fn(() => {
      value = null;
      return Promise.resolve();
    }),
    get current() {
      return value;
    },
  };
}
