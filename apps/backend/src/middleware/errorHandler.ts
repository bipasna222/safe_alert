import type { ErrorRequestHandler, RequestHandler } from 'express';
import type { Logger } from 'pino';
import { AppError, NotFoundError, type ErrorDetails } from '../errors/AppError.js';

/**
 * Centralized error handling.
 *
 * Every failure leaves the API in one envelope:
 *   { success:false, error:{ code, message, details?, requestId } }
 * Internal errors never leak stack traces or driver messages to clients. Duplicate-key
 * errors report which *fields* collided but never the colliding *values* (they may be
 * somebody else's phone number or email).
 */

interface NormalizedError {
  status: number;
  code: string;
  message: string;
  details?: ErrorDetails;
  /** Log level: unexpected failures are errors, client mistakes are not. */
  expected: boolean;
}

interface MongooseValidationLike {
  name: 'ValidationError';
  errors: Record<string, { message: string; kind?: string; path?: string }>;
}
interface MongoDuplicateLike {
  code: 11000;
  keyPattern?: Record<string, unknown>;
}
interface HttpErrorLike {
  status?: number;
  statusCode?: number;
  type?: string;
  expose?: boolean;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

export function normalizeError(error: unknown): NormalizedError {
  if (error instanceof AppError) {
    return {
      status: error.status,
      code: error.code,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
      expected: error.status < 500,
    };
  }

  const err = asRecord(error);
  const name = typeof err.name === 'string' ? err.name : '';

  // Mongoose schema validation (domain invariants such as invalid polygons or bad roles).
  if (name === 'ValidationError' && typeof err.errors === 'object' && err.errors !== null) {
    const issues = Object.values((error as MongooseValidationLike).errors).map((issue) => ({
      path: issue.path ?? '',
      message: issue.message,
      code: issue.kind ?? 'invalid',
    }));
    return {
      status: 422,
      code: 'ENTITY_INVALID',
      message: 'The data failed validation',
      details: issues,
      expected: true,
    };
  }

  // Unique index violations.
  if (err.code === 11000) {
    const fields = Object.keys((error as MongoDuplicateLike).keyPattern ?? {});
    return {
      status: 409,
      code: 'DUPLICATE_RESOURCE',
      message: 'A record with the same unique value already exists',
      details: { fields },
      expected: true,
    };
  }

  // Bad ObjectId / type casts, e.g. GET /things/not-an-id.
  if (name === 'CastError') {
    return {
      status: 400,
      code: 'INVALID_PARAMETER',
      message: `Invalid value for "${typeof err.path === 'string' ? err.path : 'parameter'}"`,
      expected: true,
    };
  }

  // Optimistic-concurrency conflict: someone else changed the document first.
  if (name === 'VersionError' || name === 'DocumentNotFoundError') {
    return {
      status: 409,
      code: 'CONFLICT_STATE',
      message: 'The record was changed by someone else. Reload and try again',
      expected: true,
    };
  }

  // Database unreachable.
  if (
    name === 'MongooseServerSelectionError' ||
    name === 'MongoServerSelectionError' ||
    name === 'MongoNetworkError' ||
    name === 'MongoNetworkTimeoutError'
  ) {
    return {
      status: 503,
      code: 'DATABASE_UNAVAILABLE',
      message: 'The service is temporarily unavailable',
      expected: false,
    };
  }

  // Errors raised by body-parser / http-errors (malformed JSON, payload too large, ...).
  const http = error as HttpErrorLike;
  const httpStatus = http.status ?? http.statusCode;
  if (typeof httpStatus === 'number' && httpStatus >= 400 && httpStatus < 500) {
    if (http.type === 'entity.parse.failed') {
      return {
        status: 400,
        code: 'INVALID_JSON',
        message: 'Request body is not valid JSON',
        expected: true,
      };
    }
    if (http.type === 'entity.too.large') {
      return {
        status: 413,
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Request body is too large',
        expected: true,
      };
    }
    return {
      status: httpStatus,
      code: 'BAD_REQUEST',
      message: 'The request could not be processed',
      expected: true,
    };
  }

  return {
    status: 500,
    code: 'INTERNAL_ERROR',
    message: 'An unexpected error occurred',
    expected: false,
  };
}

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new NotFoundError(`Route not found: ${req.method} ${req.path}`, 'ROUTE_NOT_FOUND'));
};

export function createErrorHandler(logger: Logger): ErrorRequestHandler {
  // Express identifies error handlers by their four-argument signature.
  return (error: unknown, req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const normalized = normalizeError(error);

    if (normalized.expected) {
      logger.info(
        { requestId: req.id, code: normalized.code, status: normalized.status },
        'request failed',
      );
    } else {
      logger.error(
        { requestId: req.id, err: error, code: normalized.code },
        'request failed unexpectedly',
      );
    }

    res.status(normalized.status).json({
      success: false,
      error: {
        code: normalized.code,
        message: normalized.message,
        ...(normalized.details ? { details: normalized.details } : {}),
        requestId: req.id,
      },
    });
  };
}
