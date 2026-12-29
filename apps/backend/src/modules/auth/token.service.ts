import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { AppConfig } from '../../config/env.js';
import { AuthenticationError } from '../../errors/AppError.js';

/**
 * Access tokens (JWT) and refresh tokens (opaque).
 *
 * Access JWT: HS256 with the algorithm PINNED on verification (so `alg: none` or an
 * RS/HS confusion attack cannot work), issuer and audience checked, 15-minute life. It
 * carries only identifiers (`sub` user id, `sid` session id) — the role and status are
 * always re-read from the database, so a role change or disable applies immediately.
 */

const ISSUER = 'safealert';
const AUDIENCE = 'safealert-api';

export interface AccessTokenClaims {
  userId: string;
  sessionId: string;
}

export interface TokenService {
  signAccessToken(claims: AccessTokenClaims): { token: string; expiresInSeconds: number };
  verifyAccessToken(token: string): AccessTokenClaims;
  /** 256-bit random refresh token and the hash that is stored server-side. */
  generateRefreshToken(): { token: string; hash: string };
  hashRefreshToken(token: string): string;
  /** Six-digit code for password reset. */
  generateNumericCode(): string;
  /** Keyed hash of a reset code, bound to the user so codes cannot be swapped between users. */
  hmacCode(userId: string, code: string): string;
  codesMatch(expectedHmac: string, userId: string, candidateCode: string): boolean;
}

export function createTokenService(auth: AppConfig['auth']): TokenService {
  const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

  const hmacCode = (userId: string, code: string) =>
    createHmac('sha256', auth.jwtSecret).update(`password-reset:${userId}:${code}`).digest('hex');

  return {
    signAccessToken({ userId, sessionId }) {
      const token = jwt.sign({ sid: sessionId }, auth.jwtSecret, {
        algorithm: 'HS256',
        subject: userId,
        issuer: ISSUER,
        audience: AUDIENCE,
        expiresIn: auth.accessTtlSeconds,
      });
      return { token, expiresInSeconds: auth.accessTtlSeconds };
    },

    verifyAccessToken(token) {
      try {
        const payload = jwt.verify(token, auth.jwtSecret, {
          algorithms: ['HS256'],
          issuer: ISSUER,
          audience: AUDIENCE,
        });
        if (
          typeof payload === 'string' ||
          typeof payload.sub !== 'string' ||
          typeof payload.sid !== 'string'
        ) {
          throw new AuthenticationError('Invalid access token', 'AUTH_TOKEN_INVALID');
        }
        return { userId: payload.sub, sessionId: payload.sid };
      } catch (error) {
        if (error instanceof AuthenticationError) throw error;
        if (error instanceof jwt.TokenExpiredError) {
          throw new AuthenticationError('Access token expired', 'AUTH_TOKEN_EXPIRED');
        }
        throw new AuthenticationError('Invalid access token', 'AUTH_TOKEN_INVALID');
      }
    },

    generateRefreshToken() {
      const token = randomBytes(32).toString('base64url');
      return { token, hash: sha256(token) };
    },

    hashRefreshToken: sha256,

    generateNumericCode: () => String(randomInt(0, 1_000_000)).padStart(6, '0'),

    hmacCode,

    codesMatch(expectedHmac, userId, candidateCode) {
      const expected = Buffer.from(expectedHmac, 'hex');
      const actual = Buffer.from(hmacCode(userId, candidateCode), 'hex');
      return expected.length === actual.length && timingSafeEqual(expected, actual);
    },
  };
}
