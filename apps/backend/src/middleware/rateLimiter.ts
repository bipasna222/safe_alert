import { rateLimit } from 'express-rate-limit';
import type { RequestHandler } from 'express';
import { RateLimitError } from '../errors/AppError.js';

/**
 * Global per-IP rate limit. Uses the in-memory store, which is correct only for a single API
 * instance; the Redis store (decision D1) replaces it before horizontal scaling. Stricter
 * per-route limits (login, OTP, report submission, SOS) are added with those routes.
 */
export function createGlobalRateLimiter(options: {
  windowMs: number;
  max: number;
}): RequestHandler {
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => next(new RateLimitError()),
  });
}
