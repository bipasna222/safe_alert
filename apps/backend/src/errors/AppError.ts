/**
 * Application error hierarchy.
 *
 * Throw these from services and middleware. The central error handler converts them to the
 * standard envelope `{ success:false, error:{ code, message, details?, requestId } }`.
 * `code` is a stable machine-readable string that clients can switch on.
 */

export type ErrorDetails = Record<string, unknown> | unknown[];

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: ErrorDetails,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Request validation failed', details?: ErrorDetails) {
    super(400, 'VALIDATION_FAILED', message, details);
  }
}

export class AuthenticationError extends AppError {
  constructor(message = 'Authentication required', code = 'AUTH_REQUIRED') {
    super(401, code, message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'You do not have permission to perform this action', code = 'FORBIDDEN') {
    super(403, code, message);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found', code = 'NOT_FOUND') {
    super(404, code, message);
  }
}

/** The request is well formed but conflicts with current state (duplicate, bad transition). */
export class ConflictError extends AppError {
  constructor(
    message = 'The request conflicts with the current state',
    code = 'CONFLICT',
    details?: ErrorDetails,
  ) {
    super(409, code, message, details);
  }
}

export class RateLimitError extends AppError {
  constructor(message = 'Too many requests, please try again later') {
    super(429, 'RATE_LIMITED', message);
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(message = 'Service temporarily unavailable', code = 'SERVICE_UNAVAILABLE') {
    super(503, code, message);
  }
}
