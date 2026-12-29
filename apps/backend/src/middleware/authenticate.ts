import type { Types } from 'mongoose';
import type { RequestHandler } from 'express';
import type { AppContext } from '../context.js';
import { AuthenticationError, ForbiddenError } from '../errors/AppError.js';
import { SessionModel } from '../modules/auth/session.model.js';
import { hasPermission, type Permission } from '../modules/auth/permissions.js';
import type { OrgType, UserRole } from '../modules/users/user.constants.js';
import { UserModel } from '../modules/users/user.model.js';

/** Who is calling, as established by `authenticate`. Attached to `req.auth`. */
export interface AuthContext {
  userId: Types.ObjectId;
  sessionId: Types.ObjectId;
  role: UserRole;
  orgType: OrgType;
  mustChangePassword: boolean;
}

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthContext;
  }
}

/** Reads `req.auth`, failing loudly if a route forgot to require authentication. */
export function requireAuth(req: { auth?: AuthContext }): AuthContext {
  if (!req.auth) throw new AuthenticationError();
  return req.auth;
}

export interface AuthenticateOptions {
  /** Let the caller through even while a forced password change is pending. */
  allowPasswordChangePending?: boolean;
}

/**
 * Authentication: proves who is calling and that their login is still valid.
 *
 * Beyond verifying the JWT signature it checks, on every request:
 *   1. the session exists, belongs to the user, is not revoked and has not expired
 *      (this is what makes logout, password change and "disable account" immediate);
 *   2. the user exists and is `active`;
 * and takes the role from the database, never from the token, so role changes apply at once.
 *
 * Cost: two indexed primary-key reads per request. A short-lived cache can sit here later
 * (Redis, decision D1) if profiling shows it matters.
 */
export function createAuthenticate(
  ctx: AppContext,
  options: AuthenticateOptions = {},
): RequestHandler {
  return async (req, _res, next) => {
    const header = req.get('authorization');
    const match = header ? /^Bearer\s+(\S+)$/i.exec(header) : null;
    if (!match?.[1]) throw new AuthenticationError('Authentication required', 'AUTH_REQUIRED');

    const claims = ctx.tokens.verifyAccessToken(match[1]);

    const [session, user] = await Promise.all([
      SessionModel.findById(claims.sessionId).select('user expiresAt revokedAt').lean(),
      UserModel.findById(claims.userId).select('role orgType status mustChangePassword').lean(),
    ]);

    if (
      !session ||
      String(session.user) !== claims.userId ||
      session.revokedAt ||
      session.expiresAt <= ctx.now()
    ) {
      throw new AuthenticationError('Session is no longer valid', 'AUTH_SESSION_REVOKED');
    }
    if (!user || user.status !== 'active') {
      throw new AuthenticationError('Session is no longer valid', 'AUTH_SESSION_REVOKED');
    }

    if (user.mustChangePassword && !options.allowPasswordChangePending) {
      throw new ForbiddenError(
        'You must change your temporary password before using the API',
        'PASSWORD_CHANGE_REQUIRED',
      );
    }

    req.auth = {
      userId: user._id,
      sessionId: session._id,
      role: user.role,
      orgType: user.orgType,
      mustChangePassword: user.mustChangePassword,
    };
    next();
  };
}

/** Authorization: the caller's role must hold the permission (see permissions.ts). */
export function requirePermission(permission: Permission): RequestHandler {
  return (req, _res, next) => {
    const auth = requireAuth(req);
    if (!hasPermission(auth.role, permission)) {
      throw new ForbiddenError('You do not have permission to perform this action');
    }
    next();
  };
}
