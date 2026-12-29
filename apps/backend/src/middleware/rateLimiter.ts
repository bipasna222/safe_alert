import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import type { Request, RequestHandler } from 'express';
import type { AppConfig } from '../config/env.js';
import { RateLimitError } from '../errors/AppError.js';

/**
 * Rate limiting. All limiters use the in-memory store, which is correct only for a SINGLE API
 * instance; the Redis store (decision D1) replaces it before horizontal scaling.
 */

const tooMany: RequestHandler = (_req, _res, next) => next(new RateLimitError());

const base = (windowMs: number) => ({
  windowMs,
  standardHeaders: 'draft-8' as const,
  legacyHeaders: false,
  handler: tooMany,
});

/** Global per-IP limit applied to every route except health probes. */
export function createGlobalRateLimiter(options: {
  windowMs: number;
  max: number;
}): RequestHandler {
  return rateLimit({ ...base(options.windowMs), limit: options.max });
}

const ip = (req: Request): string => ipKeyGenerator(req.ip ?? 'unknown');

function bodyIdentifier(req: Request): string {
  const body = req.body as { identifier?: unknown; email?: unknown } | undefined;
  const value =
    typeof body?.identifier === 'string'
      ? body.identifier
      : typeof body?.email === 'string'
        ? body.email
        : '';
  return value.trim().toLowerCase().slice(0, 100);
}

export interface RouteLimiters {
  /** Login: keyed by IP *and* account, so people sharing a mobile-carrier IP do not lock each other out. */
  login: RequestHandler;
  /** Registration and password-reset start/finish: keyed by IP. */
  accountFlow: RequestHandler;
  /** Report creation: keyed by user (runs after authentication). */
  report: RequestHandler;
  /** SOS: separate, more generous bucket — an emergency must not be throttled like spam. */
  sos: RequestHandler;
}

export function createRouteLimiters(config: AppConfig): RouteLimiters {
  const { windowMs, authMax, reportMax } = config.http.rateLimit;
  const perUser = (req: Request) => (req.auth ? String(req.auth.userId) : ip(req));
  return {
    login: rateLimit({
      ...base(windowMs),
      limit: authMax,
      keyGenerator: (req) => `${ip(req)}|${bodyIdentifier(req)}`,
    }),
    accountFlow: rateLimit({ ...base(windowMs), limit: authMax, keyGenerator: ip }),
    report: rateLimit({ ...base(windowMs), limit: reportMax, keyGenerator: perUser }),
    sos: rateLimit({ ...base(windowMs), limit: reportMax * 3, keyGenerator: perUser }),
  };
}
