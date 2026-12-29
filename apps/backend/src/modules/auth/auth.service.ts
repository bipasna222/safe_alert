import { trusted, type Types } from 'mongoose';
import type { AppContext } from '../../context.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import { AuthenticationError, ValidationError } from '../../errors/AppError.js';
import { identifierFilter } from '../../utils/validation.js';
import { auditRequest, recordAudit } from '../audit/audit.service.js';
import { DeviceTokenModel } from '../notifications/deviceToken.model.js';
import { toOwnProfile } from '../users/user.dto.js';
import type { UserRole } from '../users/user.constants.js';
import { UserModel, type UserDocument } from '../users/user.model.js';
import { MAX_RESET_ATTEMPTS, PasswordResetModel } from './passwordReset.model.js';
import {
  STAFF_PASSWORD_MIN_LENGTH,
  CITIZEN_PASSWORD_MIN_LENGTH,
  passwordPolicyError,
} from './password.service.js';
import { SessionModel, type SessionRevokeReason } from './session.model.js';

/**
 * Authentication use-cases. Controllers call these; nothing here knows about HTTP.
 */

const MAX_FAILED_LOGINS = 5;
const LOCKOUT_MINUTES = 15;
const RESET_CODE_MINUTES = 10;

export interface ClientMeta {
  ip?: string | undefined;
  userAgent?: string | undefined;
  requestId?: string | undefined;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  /** Seconds until `accessToken` expires. */
  expiresIn: number;
}

export interface AuthResult {
  user: ReturnType<typeof toOwnProfile>;
  tokens: TokenPair;
}

const invalidCredentials = () =>
  new AuthenticationError('Invalid credentials', 'AUTH_INVALID_CREDENTIALS');

export const isStaffRole = (role: UserRole): boolean => role !== 'citizen';

export function createAuthService(ctx: AppContext) {
  const { tokens, passwords } = ctx;

  const refreshTtlSeconds = (role: UserRole) =>
    role === 'citizen'
      ? ctx.config.auth.refreshTtlCitizenSeconds
      : ctx.config.auth.refreshTtlStaffSeconds;

  async function issueSession(user: UserDocument, meta: ClientMeta): Promise<TokenPair> {
    const refresh = tokens.generateRefreshToken();
    const session = await SessionModel.create({
      user: user._id,
      currentTokenHash: refresh.hash,
      expiresAt: new Date(ctx.now().getTime() + refreshTtlSeconds(user.role) * 1000),
      ...(meta.ip ? { ip: meta.ip } : {}),
      ...(meta.userAgent ? { userAgent: meta.userAgent.slice(0, 300) } : {}),
    });
    const access = tokens.signAccessToken({
      userId: String(user._id),
      sessionId: String(session._id),
    });
    return {
      accessToken: access.token,
      refreshToken: refresh.token,
      tokenType: 'Bearer',
      expiresIn: access.expiresInSeconds,
    };
  }

  /** Revokes live sessions of a user (optionally keeping one). Returns how many were revoked. */
  async function revokeSessions(
    userId: Types.ObjectId | string,
    reason: SessionRevokeReason,
    exceptSessionId?: Types.ObjectId,
  ): Promise<number> {
    const result = await SessionModel.updateMany(
      {
        user: userId,
        revokedAt: null,
        ...(exceptSessionId ? { _id: trusted({ $ne: exceptSessionId }) } : {}),
      },
      { $set: { revokedAt: ctx.now(), revokedReason: reason } },
    );
    return result.modifiedCount;
  }

  async function deactivateDevices(userId: Types.ObjectId | string): Promise<void> {
    await DeviceTokenModel.updateMany(
      { user: userId, isActive: true },
      { $set: { isActive: false } },
    );
  }

  async function recordFailedLogin(user: UserDocument): Promise<void> {
    const updated = await UserModel.findOneAndUpdate(
      { _id: user._id },
      { $inc: { failedLoginCount: 1 } },
      { returnDocument: 'after', projection: 'failedLoginCount' },
    );
    if (updated && updated.failedLoginCount >= MAX_FAILED_LOGINS) {
      await UserModel.updateOne(
        { _id: user._id },
        {
          $set: {
            failedLoginCount: 0,
            lockedUntil: new Date(ctx.now().getTime() + LOCKOUT_MINUTES * 60_000),
          },
        },
      );
    }
  }

  /**
   * Shared credential check for citizen and staff login.
   *
   * Every failure — unknown account, wrong password, wrong account type, disabled, locked —
   * produces the SAME error, and an unknown account still costs a full bcrypt comparison, so
   * neither the response nor its timing reveals which identifiers exist.
   */
  async function verifyCredentials(
    where: { email: string } | { phone: string },
    password: string,
    accept: (role: UserRole) => boolean,
  ): Promise<UserDocument> {
    const user = await UserModel.findOne(where).select('+passwordHash');
    if (!user) {
      await passwords.burn(password);
      throw invalidCredentials();
    }
    const passwordOk = await passwords.verify(password, user.passwordHash);
    const locked = Boolean(user.lockedUntil && user.lockedUntil > ctx.now());

    if (!passwordOk) {
      if (!locked) await recordFailedLogin(user);
      throw invalidCredentials();
    }
    if (locked || user.status !== 'active' || !accept(user.role)) throw invalidCredentials();

    await UserModel.updateOne(
      { _id: user._id },
      { $set: { failedLoginCount: 0, lastLoginAt: ctx.now() }, $unset: { lockedUntil: 1 } },
    );
    return user;
  }

  return {
    issueSession,
    revokeSessions,
    deactivateDevices,

    /** Public registration. Can ONLY create a citizen: the role is not an input. */
    async registerCitizen(
      input: {
        phone: string;
        password: string;
        displayName: string;
        email?: string | undefined;
        language?: 'ne' | 'en' | undefined;
        homeArea?:
          { districtCode?: string | undefined; municipalityCode?: string | undefined } | undefined;
      },
      meta: ClientMeta,
    ): Promise<AuthResult> {
      const problem = passwordPolicyError(input.password, CITIZEN_PASSWORD_MIN_LENGTH);
      if (problem)
        throw new ValidationError(problem, [
          { location: 'body', path: 'password', message: problem, code: 'weak_password' },
        ]);

      const user = await UserModel.create({
        role: 'citizen',
        phone: input.phone,
        ...(input.email ? { email: input.email } : {}),
        passwordHash: await passwords.hash(input.password),
        displayName: input.displayName,
        ...(input.language ? { language: input.language } : {}),
        ...(input.homeArea ? { homeArea: input.homeArea } : {}),
        passwordChangedAt: ctx.now(),
      });
      return { user: toOwnProfile(user), tokens: await issueSession(user, meta) };
    },

    async loginCitizen(
      input: { identifier: string; password: string },
      meta: ClientMeta,
    ): Promise<AuthResult> {
      const user = await verifyCredentials(
        identifierFilter(input.identifier),
        input.password,
        (role) => role === 'citizen',
      );
      return { user: toOwnProfile(user), tokens: await issueSession(user, meta) };
    },

    async loginStaff(
      input: { email: string; password: string },
      meta: ClientMeta,
    ): Promise<AuthResult> {
      const auditFailure = async (): Promise<void> => {
        const known = await UserModel.findOne({ email: input.email }).select('role').lean();
        await recordAudit({
          action: 'auth.staff_login',
          outcome: 'failure',
          ...(known && isStaffRole(known.role)
            ? { actor: { id: known._id, role: known.role } }
            : {}),
          summary: 'Staff login failed',
          request: auditRequest(meta),
        });
      };

      let user: UserDocument;
      try {
        user = await verifyCredentials({ email: input.email }, input.password, isStaffRole);
      } catch (error) {
        await auditFailure();
        throw error;
      }
      await recordAudit({
        action: 'auth.staff_login',
        actor: { id: user._id, role: user.role },
        summary: 'Staff login succeeded',
        request: auditRequest(meta),
      });
      return { user: toOwnProfile(user), tokens: await issueSession(user, meta) };
    },

    /**
     * Rotates the refresh token. Presenting a token that was already rotated away is treated
     * as theft: the whole session is revoked, so both the thief and the victim must sign in
     * again.
     */
    async refresh(refreshToken: string, meta: ClientMeta): Promise<TokenPair> {
      const hash = tokens.hashRefreshToken(refreshToken);
      const session = await SessionModel.findOne({ currentTokenHash: hash });

      if (!session) {
        const replayed = await SessionModel.findOne({ previousTokenHash: hash });
        if (replayed && !replayed.revokedAt) {
          await SessionModel.updateOne(
            { _id: replayed._id, revokedAt: null },
            { $set: { revokedAt: ctx.now(), revokedReason: 'refresh_reuse' } },
          );
          const owner = await UserModel.findById(replayed.user).select('role').lean();
          await recordAudit({
            action: 'auth.refresh_reuse',
            outcome: 'denied',
            ...(owner ? { actor: { id: owner._id, role: owner.role } } : {}),
            summary: 'A rotated refresh token was presented again; session revoked',
            request: auditRequest(meta),
          });
          throw new AuthenticationError('Session revoked', 'AUTH_SESSION_REVOKED');
        }
        throw new AuthenticationError('Invalid refresh token', 'AUTH_REFRESH_INVALID');
      }
      if (session.revokedAt)
        throw new AuthenticationError('Session revoked', 'AUTH_SESSION_REVOKED');
      if (session.expiresAt <= ctx.now())
        throw new AuthenticationError('Refresh token expired', 'AUTH_REFRESH_INVALID');

      const user = await UserModel.findById(session.user);
      if (!user || user.status !== 'active') {
        await SessionModel.updateOne(
          { _id: session._id },
          { $set: { revokedAt: ctx.now(), revokedReason: 'account_disabled' } },
        );
        throw new AuthenticationError('Session revoked', 'AUTH_SESSION_REVOKED');
      }

      const next = tokens.generateRefreshToken();
      const now = ctx.now();
      // Conditional on the token we just read: two concurrent refreshes cannot both win.
      const rotated = await SessionModel.findOneAndUpdate(
        { _id: session._id, currentTokenHash: hash, revokedAt: null },
        {
          $set: {
            currentTokenHash: next.hash,
            previousTokenHash: hash,
            rotatedAt: now,
            lastUsedAt: now,
            expiresAt: new Date(now.getTime() + refreshTtlSeconds(user.role) * 1000),
            ...(meta.ip ? { ip: meta.ip } : {}),
          },
        },
        { returnDocument: 'after' },
      );
      if (!rotated) throw new AuthenticationError('Invalid refresh token', 'AUTH_REFRESH_INVALID');

      const access = tokens.signAccessToken({
        userId: String(user._id),
        sessionId: String(session._id),
      });
      return {
        accessToken: access.token,
        refreshToken: next.token,
        tokenType: 'Bearer',
        expiresIn: access.expiresInSeconds,
      };
    },

    /** Ends the current login. The access token stops working at once (session check). */
    async logout(auth: AuthContext, installationId?: string): Promise<void> {
      await SessionModel.updateOne(
        { _id: auth.sessionId, revokedAt: null },
        { $set: { revokedAt: ctx.now(), revokedReason: 'logout' } },
      );
      if (installationId) {
        await DeviceTokenModel.updateOne(
          { user: auth.userId, installationId },
          { $set: { isActive: false } },
        );
      }
    },

    async logoutAll(auth: AuthContext): Promise<number> {
      const revoked = await revokeSessions(auth.userId, 'logout_all');
      await deactivateDevices(auth.userId);
      return revoked;
    },

    /**
     * Starts a password reset for a CITIZEN. Always completes silently so the caller cannot
     * tell whether the account exists. (Staff passwords are reset by an administrator.)
     */
    async requestPasswordReset(input: { identifier: string }): Promise<void> {
      const where = identifierFilter(input.identifier);
      const user = await UserModel.findOne({ ...where, role: 'citizen', status: 'active' }).select(
        '_id phone email',
      );
      if (!user) return;

      const code = tokens.generateNumericCode();
      await PasswordResetModel.updateMany(
        { user: user._id, usedAt: null },
        { $set: { usedAt: ctx.now() } },
      ); // only the newest code is valid
      await PasswordResetModel.create({
        user: user._id,
        codeHmac: tokens.hmacCode(String(user._id), code),
        expiresAt: new Date(ctx.now().getTime() + RESET_CODE_MINUTES * 60_000),
      });

      try {
        await ctx.otpSender.send({
          purpose: 'password_reset',
          code,
          expiresInMinutes: RESET_CODE_MINUTES,
          ...('email' in where ? { email: where.email } : { phone: where.phone }),
        });
      } catch (error) {
        // Never surface delivery problems to the caller (would reveal the account exists).
        ctx.logger.error({ err: error }, 'failed to deliver password reset code');
      }
    },

    async resetPassword(
      input: { identifier: string; code: string; newPassword: string },
      meta: ClientMeta,
    ): Promise<void> {
      const invalidCode = () =>
        new ValidationError('The code is invalid or has expired', [
          {
            location: 'body',
            path: 'code',
            message: 'Invalid or expired code',
            code: 'RESET_CODE_INVALID',
          },
        ]);
      const problem = passwordPolicyError(input.newPassword, CITIZEN_PASSWORD_MIN_LENGTH);
      if (problem)
        throw new ValidationError(problem, [
          { location: 'body', path: 'newPassword', message: problem, code: 'weak_password' },
        ]);

      const user = await UserModel.findOne({
        ...identifierFilter(input.identifier),
        role: 'citizen',
        status: 'active',
      }).select('_id');
      if (!user) throw invalidCode();

      const pending = await PasswordResetModel.findOne({
        user: user._id,
        usedAt: null,
        expiresAt: trusted({ $gt: ctx.now() }),
      })
        .sort({ createdAt: -1 })
        .select('_id');
      if (!pending) throw invalidCode();

      // Count the attempt BEFORE comparing, atomically, so parallel guesses cannot exceed the cap.
      const attempt = await PasswordResetModel.findOneAndUpdate(
        { _id: pending._id, usedAt: null, attempts: trusted({ $lt: MAX_RESET_ATTEMPTS }) },
        { $inc: { attempts: 1 } },
        { returnDocument: 'after' },
      ).select('+codeHmac');
      if (!attempt || !tokens.codesMatch(attempt.codeHmac, String(user._id), input.code))
        throw invalidCode();

      // Single use: only one concurrent request can flip usedAt.
      const consumed = await PasswordResetModel.updateOne(
        { _id: attempt._id, usedAt: null },
        { $set: { usedAt: ctx.now() } },
      );
      if (consumed.modifiedCount !== 1) throw invalidCode();

      await UserModel.updateOne(
        { _id: user._id },
        {
          $set: {
            passwordHash: await passwords.hash(input.newPassword),
            passwordChangedAt: ctx.now(),
            failedLoginCount: 0,
          },
          $unset: { lockedUntil: 1 },
        },
      );
      await revokeSessions(user._id, 'password_reset');
      await deactivateDevices(user._id);
      await recordAudit({
        action: 'auth.password_reset',
        actor: { id: user._id, role: 'citizen' },
        summary: 'Password reset with one-time code',
        request: auditRequest(meta),
      });
    },

    /** Change own password (also completes a forced first-login change). Other sessions end. */
    async changePassword(
      auth: AuthContext,
      input: { currentPassword: string; newPassword: string },
      meta: ClientMeta,
    ): Promise<void> {
      const user = await UserModel.findById(auth.userId).select('+passwordHash role');
      if (!user || !(await passwords.verify(input.currentPassword, user.passwordHash))) {
        throw new ValidationError('Current password is incorrect', [
          {
            location: 'body',
            path: 'currentPassword',
            message: 'Incorrect password',
            code: 'CURRENT_PASSWORD_INCORRECT',
          },
        ]);
      }
      const minimum = isStaffRole(user.role)
        ? STAFF_PASSWORD_MIN_LENGTH
        : CITIZEN_PASSWORD_MIN_LENGTH;
      const problem =
        passwordPolicyError(input.newPassword, minimum) ??
        (input.newPassword === input.currentPassword
          ? 'New password must differ from the current one'
          : null);
      if (problem)
        throw new ValidationError(problem, [
          { location: 'body', path: 'newPassword', message: problem, code: 'weak_password' },
        ]);

      await UserModel.updateOne(
        { _id: user._id },
        {
          $set: {
            passwordHash: await passwords.hash(input.newPassword),
            passwordChangedAt: ctx.now(),
            mustChangePassword: false,
          },
        },
      );
      await revokeSessions(user._id, 'password_change', auth.sessionId);
      await recordAudit({
        action: 'auth.password_change',
        actor: { id: user._id, role: user.role },
        summary: 'Password changed',
        request: auditRequest(meta),
      });
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
