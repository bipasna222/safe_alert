import { ApiError, apiFieldErrors, errorMessageKey, isRetryable, NetworkError, TimeoutError } from './errors';

describe('error messages', () => {
  it('distinguishes offline from slow', () => {
    expect(errorMessageKey(new NetworkError())).toBe('errors.network');
    expect(errorMessageKey(new TimeoutError())).toBe('errors.timeout');
  });

  it('maps known API codes, and falls back by status', () => {
    expect(errorMessageKey(new ApiError(401, 'AUTH_INVALID_CREDENTIALS', 'x'))).toBe('errors.invalidCredentials');
    expect(errorMessageKey(new ApiError(503, 'NO_STATION_AVAILABLE', 'x'))).toBe('errors.noStation');
    expect(errorMessageKey(new ApiError(502, 'SOMETHING_NEW', 'x'))).toBe('errors.server');
    expect(errorMessageKey(new ApiError(409, 'SOMETHING_NEW', 'x'))).toBe('errors.conflict');
    expect(errorMessageKey(new Error('boom'))).toBe('errors.unknown');
  });

  it('prefers the friendlier wording for backend detail codes', () => {
    const wrongCode = new ApiError(400, 'VALIDATION_FAILED', 'x', [{ location: 'body', path: 'code', message: 'Invalid code', code: 'RESET_CODE_INVALID' }]);
    expect(errorMessageKey(wrongCode)).toBe('errors.resetCodeInvalid');
  });

  it('extracts field errors from VALIDATION_FAILED details (dotted string paths)', () => {
    const error = new ApiError(400, 'VALIDATION_FAILED', 'x', [
      { location: 'body', path: 'newPassword', message: 'Too common', code: 'weak_password' },
      { location: 'body', path: 'location.latitude', message: 'Out of range', code: 'too_big' },
      { location: 'body', path: 'newPassword', message: 'second message ignored', code: 'other' },
    ]);
    expect(apiFieldErrors(error)).toEqual({ newPassword: 'errors.weakPassword', location: 'Out of range' });
    expect(apiFieldErrors(new ApiError(409, 'DUPLICATE_RESOURCE', 'x'))).toEqual({});
  });

  it('retries only what could succeed on a second try', () => {
    expect(isRetryable(new NetworkError())).toBe(true);
    expect(isRetryable(new ApiError(503, 'X', 'x'))).toBe(true);
    expect(isRetryable(new ApiError(400, 'VALIDATION_FAILED', 'x'))).toBe(false);
    expect(isRetryable(new ApiError(401, 'AUTH_TOKEN_EXPIRED', 'x'))).toBe(false);
  });
});
