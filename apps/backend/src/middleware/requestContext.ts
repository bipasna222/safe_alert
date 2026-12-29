import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';

declare module 'express-serve-static-core' {
  interface Request {
    /** Correlation id: returned in the `X-Request-Id` header and in every error body. */
    id: string;
  }
}

// An id supplied by a trusted proxy/client is accepted only if it is short and boring, so it
// can never smuggle control characters or huge strings into logs and headers.
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;

export const requestContext: RequestHandler = (req, res, next) => {
  const incoming = req.get('x-request-id');
  req.id = incoming && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
  res.setHeader('X-Request-Id', req.id);
  next();
};
