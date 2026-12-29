import type { TranslationKey } from '@/i18n/en';

/** An error answer from the SafeAlert API (`{ success:false, error:{ code, message, details?, requestId } }`). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** The request never got an HTTP answer: offline, DNS failure, connection refused, TLS error. */
export class NetworkError extends Error {
  /** Brand: keeps the type distinct from a plain `Error` for narrowing. */
  readonly network = true as const;
  constructor(message = 'Network request failed', options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'NetworkError';
  }
}

export class TimeoutError extends NetworkError {
  constructor() {
    super('Request timed out');
    this.name = 'TimeoutError';
  }
}

export const isNetworkError = (error: unknown): error is NetworkError => error instanceof NetworkError;
export const isApiError = (error: unknown, code?: string): error is ApiError =>
  error instanceof ApiError && (code === undefined || error.code === code);

/** Session-ending codes: the person must sign in again. */
export const SESSION_ENDED_CODES = new Set(['AUTH_SESSION_REVOKED', 'AUTH_REFRESH_INVALID', 'AUTH_REQUIRED']);

const CODE_KEYS: Record<string, TranslationKey> = {
  AUTH_INVALID_CREDENTIALS: 'errors.invalidCredentials',
  AUTH_SESSION_REVOKED: 'errors.sessionExpired',
  AUTH_REFRESH_INVALID: 'errors.sessionExpired',
  AUTH_TOKEN_EXPIRED: 'errors.sessionExpired',
  AUTH_TOKEN_INVALID: 'errors.sessionExpired',
  AUTH_REQUIRED: 'errors.sessionExpired',
  DUPLICATE_RESOURCE: 'errors.duplicateAccount',
  RATE_LIMITED: 'errors.rateLimited',
  FORBIDDEN: 'errors.forbidden',
  REPORT_NOT_FOUND: 'errors.notFound',
  NOT_FOUND: 'errors.notFound',
  NO_STATION_AVAILABLE: 'errors.noStation',
  REPORT_NOT_CANCELLABLE: 'errors.notCancellable',
  NO_INFORMATION_REQUESTED: 'errors.noInformationRequested',
  BAD_RESPONSE: 'errors.badResponse',
};

/** Validation-detail codes that have their own, friendlier wording. */
const DETAIL_CODE_KEYS: Record<string, TranslationKey> = {
  RESET_CODE_INVALID: 'errors.resetCodeInvalid',
  weak_password: 'errors.weakPassword',
  CURRENT_PASSWORD_INCORRECT: 'errors.currentPasswordIncorrect',
};

interface DetailIssue {
  path?: unknown;
  message?: unknown;
  code?: unknown;
}

function detailIssues(error: ApiError): DetailIssue[] {
  return Array.isArray(error.details) ? (error.details as DetailIssue[]) : [];
}

/** The one message to show for any failure. */
export function errorMessageKey(error: unknown): TranslationKey {
  if (error instanceof TimeoutError) return 'errors.timeout';
  if (error instanceof NetworkError) return 'errors.network';
  if (error instanceof ApiError) {
    for (const issue of detailIssues(error)) {
      const key = typeof issue.code === 'string' ? DETAIL_CODE_KEYS[issue.code] : undefined;
      if (key) return key;
    }
    const mapped = CODE_KEYS[error.code];
    if (mapped) return mapped;
    if (error.status >= 500) return 'errors.server';
    if (error.status === 409) return 'errors.conflict';
    if (error.status === 404) return 'errors.notFound';
  }
  return 'errors.unknown';
}

/**
 * Field-level messages from a `VALIDATION_FAILED` answer, keyed by top-level field name.
 * Values are translation keys when we have one, otherwise the server's (English) message.
 */
export function apiFieldErrors(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError) || error.code !== 'VALIDATION_FAILED') return {};
  const out: Record<string, string> = {};
  for (const issue of detailIssues(error)) {
    const rawPath: unknown = Array.isArray(issue.path) ? (issue.path as unknown[])[0] : issue.path;
    const field = typeof rawPath === 'string' ? rawPath.split('.')[0] : undefined;
    if (!field || field in out) continue;
    const key = typeof issue.code === 'string' ? DETAIL_CODE_KEYS[issue.code] : undefined;
    out[field] = key ?? (typeof issue.message === 'string' ? issue.message : 'errors.unknown');
  }
  return out;
}

/** Whether retrying the same request could succeed (used by query retry policies). */
export function isRetryable(error: unknown): boolean {
  if (error instanceof NetworkError) return true;
  if (error instanceof ApiError) return error.status >= 500 || error.status === 408;
  return false;
}
