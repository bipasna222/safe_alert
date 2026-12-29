import jwt from 'jsonwebtoken';
import { beforeEach, describe, expect, it } from 'vitest';
import { PasswordResetModel } from '../../src/modules/auth/passwordReset.model.js';
import { SessionModel } from '../../src/modules/auth/session.model.js';
import { AuditLogModel } from '../../src/modules/audit/auditLog.model.js';
import { DeviceTokenModel } from '../../src/modules/notifications/deviceToken.model.js';
import { UserModel } from '../../src/modules/users/user.model.js';
import { TEST_JWT_SECRET } from '../helpers/factories.js';
import { PASSWORD, createHarness } from '../helpers/harness.js';
import { useTestDatabase } from '../helpers/testDatabase.js';

useTestDatabase();
const h = createHarness();
const { api } = h;

beforeEach(() => {
  h.otp.messages.length = 0; // the capture list is shared by the whole file
});

const register = (body: Record<string, unknown> = {}) =>
  api
    .post('/api/v1/auth/register')
    .send({ phone: '9841234567', password: PASSWORD, displayName: 'Sita Gurung', ...body });

describe('POST /auth/register', () => {
  it('creates a citizen, signs them in, and never stores or returns the password', async () => {
    const res = await register();
    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.data.user).toMatchObject({
      role: 'citizen',
      phone: '+9779841234567',
      phoneVerified: false,
    });
    expect(res.body.data.user.pseudonym).toMatch(/^Citizen-/);
    expect(res.body.data.tokens).toMatchObject({ tokenType: 'Bearer', expiresIn: 900 });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|\$2[aby]\$/);

    const stored = await UserModel.findOne({ phone: '+9779841234567' }).select('+passwordHash');
    expect(stored?.passwordHash).toMatch(/^\$2b\$04\$/); // bcrypt, cost from config (4 in tests)
    expect(stored?.passwordHash).not.toContain(PASSWORD);
  });

  it('cannot be used to create privileged accounts (role/orgType are not accepted)', async () => {
    for (const extra of [
      { role: 'government_admin' },
      { orgType: 'government' },
      { status: 'active' },
      { mustChangePassword: false },
    ]) {
      const res = await register(extra);
      expect(res.status, JSON.stringify(extra)).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    }
    expect(await UserModel.countDocuments()).toBe(0);
  });

  it('rejects a duplicate phone however it is written, without echoing it', async () => {
    expect((await register({ phone: '9841234567' })).status).toBe(201);
    const dup = await register({ phone: '+977 984-123-4567' });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toMatchObject({
      code: 'DUPLICATE_RESOURCE',
      details: { fields: ['phone'] },
    });
    expect(JSON.stringify(dup.body)).not.toContain('9841234567');
  });

  it('enforces the password policy and valid phone numbers', async () => {
    expect((await register({ password: 'short' })).status).toBe(400);
    expect((await register({ password: 'password123' })).status).toBe(400); // too common
    expect((await register({ password: 'x'.repeat(200) })).status).toBe(400);
    expect((await register({ phone: '12345' })).status).toBe(400);
    expect((await register({ phone: 'not-a-phone' })).status).toBe(400);
  });
});

describe('POST /auth/login and /auth/staff/login', () => {
  it('signs a citizen in by phone or e-mail', async () => {
    await register({ email: 'sita@example.np' });
    const byPhone = await api
      .post('/api/v1/auth/login')
      .send({ identifier: '984 123 4567', password: PASSWORD });
    const byEmail = await api
      .post('/api/v1/auth/login')
      .send({ identifier: 'SITA@example.np', password: PASSWORD });
    expect(byPhone.status).toBe(200);
    expect(byEmail.status).toBe(200);
  });

  it('gives the identical answer for unknown account, wrong password and wrong account type', async () => {
    await register();
    await h.signUp('dispatcher');
    const attempts = await Promise.all([
      api.post('/api/v1/auth/login').send({ identifier: '9800000000', password: PASSWORD }),
      api
        .post('/api/v1/auth/login')
        .send({ identifier: '9841234567', password: 'wrong-password-1' }),
      api
        .post('/api/v1/auth/login')
        .send({ identifier: 'dispatcher.1@safealert.test', password: PASSWORD }),
    ]);
    for (const res of attempts) {
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('AUTH_INVALID_CREDENTIALS');
      expect(res.body.error.message).toBe('Invalid credentials');
    }
  });

  it('keeps citizens out of the staff endpoint and staff out of the citizen endpoint', async () => {
    await register({ email: 'citizen@example.np' });
    const staff = await h.signUp('government_verifier');
    expect(
      (
        await api
          .post('/api/v1/auth/staff/login')
          .send({ email: 'citizen@example.np', password: PASSWORD })
      ).status,
    ).toBe(401);
    expect(
      (
        await api
          .post('/api/v1/auth/login')
          .send({ identifier: staff.identifier, password: PASSWORD })
      ).status,
    ).toBe(401);
  });

  it('locks the account after 5 wrong passwords, even for the right password', async () => {
    await register();
    for (let i = 0; i < 5; i++) {
      await api
        .post('/api/v1/auth/login')
        .send({ identifier: '9841234567', password: 'wrong-password-1' });
    }
    const locked = await api
      .post('/api/v1/auth/login')
      .send({ identifier: '9841234567', password: PASSWORD });
    expect(locked.status).toBe(401);
    expect(locked.body.error.code).toBe('AUTH_INVALID_CREDENTIALS'); // no "locked" tell

    await UserModel.updateOne(
      { phone: '+9779841234567' },
      { $set: { lockedUntil: new Date(Date.now() - 1000) } },
    );
    expect(
      (await api.post('/api/v1/auth/login').send({ identifier: '9841234567', password: PASSWORD }))
        .status,
    ).toBe(200);
  });

  it('refuses disabled and suspended accounts', async () => {
    await register();
    await UserModel.updateOne({ phone: '+9779841234567' }, { $set: { status: 'suspended' } });
    expect(
      (await api.post('/api/v1/auth/login').send({ identifier: '9841234567', password: PASSWORD }))
        .status,
    ).toBe(401);
  });

  it('audits staff logins (success and failure) without storing the password', async () => {
    const staff = await h.signUp('police_admin');
    await api
      .post('/api/v1/auth/staff/login')
      .send({ email: staff.identifier, password: 'wrong-password-123' });
    const entries = await AuditLogModel.find({ action: 'auth.staff_login' })
      .sort({ createdAt: 1 })
      .lean();
    expect(entries.map((e) => e.outcome)).toEqual(['success', 'failure']);
    expect(JSON.stringify(entries)).not.toContain(PASSWORD);
  });
});

describe('access tokens', () => {
  it('require a bearer token on protected routes', async () => {
    const none = await api.get('/api/v1/me');
    expect(none.status).toBe(401);
    expect(none.body.error.code).toBe('AUTH_REQUIRED');
    expect((await api.get('/api/v1/me').set('Authorization', 'Basic abc')).body.error.code).toBe(
      'AUTH_REQUIRED',
    );
    expect(
      (await api.get('/api/v1/me').set('Authorization', 'Bearer not.a.jwt')).body.error.code,
    ).toBe('AUTH_TOKEN_INVALID');
  });

  it('rejects expired tokens distinctly, so clients know to refresh', async () => {
    const user = await h.signUp('citizen');
    const session = await SessionModel.findOne({ user: user._id });
    const expired = jwt.sign({ sid: String(session!._id) }, TEST_JWT_SECRET, {
      algorithm: 'HS256',
      subject: user.id,
      issuer: 'safealert',
      audience: 'safealert-api',
      expiresIn: -30,
    });
    const res = await api.get('/api/v1/me').set('Authorization', `Bearer ${expired}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('AUTH_TOKEN_EXPIRED');
  });

  it('rejects forged tokens: wrong secret, alg=none, wrong audience', async () => {
    const user = await h.signUp('citizen');
    const session = await SessionModel.findOne({ user: user._id });
    const claims = { sid: String(session!._id) };
    const base = {
      subject: user.id,
      issuer: 'safealert',
      audience: 'safealert-api',
      expiresIn: 600,
    };

    const wrongSecret = jwt.sign(claims, 'another-secret-another-secret-another-secret', {
      algorithm: 'HS256',
      ...base,
    });
    const wrongAudience = jwt.sign(claims, TEST_JWT_SECRET, {
      algorithm: 'HS256',
      ...base,
      audience: 'something-else',
    });
    const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const none = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ ...claims, sub: user.id, iss: 'safealert', aud: 'safealert-api', exp: Math.floor(Date.now() / 1000) + 600 })}.`;

    for (const token of [wrongSecret, wrongAudience, none]) {
      const res = await api.get('/api/v1/me').set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('AUTH_TOKEN_INVALID');
    }
  });

  it('stop working immediately when the user is disabled or the role is read fresh from the database', async () => {
    const user = await h.signUp('citizen');
    expect((await api.get('/api/v1/me').set('Authorization', user.bearer)).status).toBe(200);
    await UserModel.updateOne({ _id: user._id }, { $set: { status: 'disabled' } });
    const res = await api.get('/api/v1/me').set('Authorization', user.bearer);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('AUTH_SESSION_REVOKED');
  });
});

describe('refresh tokens', () => {
  it('rotate on every use', async () => {
    const user = await h.signUp('citizen');
    const first = await api.post('/api/v1/auth/refresh').send({ refreshToken: user.refreshToken });
    expect(first.status).toBe(200);
    expect(first.body.data.refreshToken).not.toBe(user.refreshToken);
    expect(
      (await api.get('/api/v1/me').set('Authorization', `Bearer ${first.body.data.accessToken}`))
        .status,
    ).toBe(200);

    const second = await api
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: first.body.data.refreshToken });
    expect(second.status).toBe(200);
  });

  it('treat a replayed (already rotated) token as theft and revoke the whole session', async () => {
    const user = await h.signUp('citizen');
    const rotated = await api
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: user.refreshToken });
    const replay = await api.post('/api/v1/auth/refresh').send({ refreshToken: user.refreshToken });
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('AUTH_SESSION_REVOKED');

    // The legitimate newest token and its access token are dead too.
    expect(
      (
        await api
          .post('/api/v1/auth/refresh')
          .send({ refreshToken: rotated.body.data.refreshToken })
      ).status,
    ).toBe(401);
    expect(
      (await api.get('/api/v1/me').set('Authorization', `Bearer ${rotated.body.data.accessToken}`))
        .status,
    ).toBe(401);
    expect(await AuditLogModel.countDocuments({ action: 'auth.refresh_reuse' })).toBe(1);
  });

  it('are stored only as hashes', async () => {
    const user = await h.signUp('citizen');
    const sessions = await SessionModel.find({ user: user._id }).lean();
    expect(JSON.stringify(sessions)).not.toContain(user.refreshToken);
  });

  it('reject garbage and expired sessions', async () => {
    const user = await h.signUp('citizen');
    expect(
      (await api.post('/api/v1/auth/refresh').send({ refreshToken: 'x'.repeat(43) })).body.error
        .code,
    ).toBe('AUTH_REFRESH_INVALID');
    await SessionModel.updateOne(
      { user: user._id },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    expect(
      (await api.post('/api/v1/auth/refresh').send({ refreshToken: user.refreshToken })).status,
    ).toBe(401);
  });

  it('cannot be used for staff after the staff account is disabled', async () => {
    const staff = await h.signUp('dispatcher');
    await UserModel.updateOne({ _id: staff._id }, { $set: { status: 'disabled' } });
    const res = await api.post('/api/v1/auth/refresh').send({ refreshToken: staff.refreshToken });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('AUTH_SESSION_REVOKED');
  });
});

describe('logout', () => {
  it('ends the session at once: access and refresh tokens both stop working', async () => {
    const user = await h.signUp('citizen');
    expect(
      (await api.post('/api/v1/auth/logout').set('Authorization', user.bearer).send({})).status,
    ).toBe(200);
    expect((await api.get('/api/v1/me').set('Authorization', user.bearer)).body.error.code).toBe(
      'AUTH_SESSION_REVOKED',
    );
    expect(
      (await api.post('/api/v1/auth/refresh').send({ refreshToken: user.refreshToken })).status,
    ).toBe(401);
  });

  it('can switch off push for the device being signed out', async () => {
    const user = await h.signUp('citizen');
    await DeviceTokenModel.create({
      user: user._id,
      platform: 'android',
      fcmToken: 'f'.repeat(40),
      installationId: 'install-logout-1',
    });
    await api
      .post('/api/v1/auth/logout')
      .set('Authorization', user.bearer)
      .send({ installationId: 'install-logout-1' });
    expect((await DeviceTokenModel.findOne({ user: user._id }))?.isActive).toBe(false);
  });

  it('logout-all revokes every session of the account only', async () => {
    const a = await h.signUp('citizen');
    const secondLogin = await api
      .post('/api/v1/auth/login')
      .send({ identifier: a.identifier, password: PASSWORD });
    const other = await h.signUp('citizen');
    const res = await api.post('/api/v1/auth/logout-all').set('Authorization', a.bearer);
    expect(res.body.data.sessionsRevoked).toBe(2);
    expect(
      (
        await api
          .get('/api/v1/me')
          .set('Authorization', `Bearer ${secondLogin.body.data.tokens.accessToken}`)
      ).status,
    ).toBe(401);
    expect((await api.get('/api/v1/me').set('Authorization', other.bearer)).status).toBe(200);
  });
});

describe('password reset', () => {
  it('answers identically for existing and unknown accounts', async () => {
    const citizen = await h.signUp('citizen');
    const known = await api
      .post('/api/v1/auth/password/forgot')
      .send({ identifier: citizen.identifier });
    const unknown = await api
      .post('/api/v1/auth/password/forgot')
      .send({ identifier: '9800000000' });
    expect(known.status).toBe(202);
    expect(unknown.status).toBe(202);
    expect(known.body).toEqual(unknown.body);
    expect(h.otp.messages).toHaveLength(1);
  });

  it('completes with the emailed/SMS code, signs out everywhere and enforces single use', async () => {
    const user = await h.signUp('citizen');
    await api.post('/api/v1/auth/password/forgot').send({ identifier: user.identifier });
    const code = h.otp.last!.code;
    expect(code).toMatch(/^\d{6}$/);
    expect(h.otp.last).toMatchObject({ phone: user.identifier, purpose: 'password_reset' });

    const stored = await PasswordResetModel.findOne({ user: user._id }).select('+codeHmac').lean();
    expect(stored?.codeHmac).not.toContain(code); // only an HMAC is stored

    const reset = await api
      .post('/api/v1/auth/password/reset')
      .send({ identifier: user.identifier, code, newPassword: 'a-brand-new-passphrase' });
    expect(reset.status).toBe(200);
    expect((await api.get('/api/v1/me').set('Authorization', user.bearer)).status).toBe(401);
    expect(
      (
        await api
          .post('/api/v1/auth/login')
          .send({ identifier: user.identifier, password: PASSWORD })
      ).status,
    ).toBe(401);
    expect(
      (
        await api
          .post('/api/v1/auth/login')
          .send({ identifier: user.identifier, password: 'a-brand-new-passphrase' })
      ).status,
    ).toBe(200);

    const again = await api
      .post('/api/v1/auth/password/reset')
      .send({ identifier: user.identifier, code, newPassword: 'yet-another-passphrase' });
    expect(again.status).toBe(400);
    expect(again.body.error.details[0].code).toBe('RESET_CODE_INVALID');
  });

  it('allows only 5 wrong guesses, then even the right code fails', async () => {
    const user = await h.signUp('citizen');
    await api.post('/api/v1/auth/password/forgot').send({ identifier: user.identifier });
    const code = h.otp.last!.code;
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      await api
        .post('/api/v1/auth/password/reset')
        .send({ identifier: user.identifier, code: wrong, newPassword: 'a-brand-new-passphrase' });
    }
    const res = await api
      .post('/api/v1/auth/password/reset')
      .send({ identifier: user.identifier, code, newPassword: 'a-brand-new-passphrase' });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].code).toBe('RESET_CODE_INVALID');
  });

  it('only the newest code works, and expired codes do not', async () => {
    const user = await h.signUp('citizen');
    await api.post('/api/v1/auth/password/forgot').send({ identifier: user.identifier });
    const oldCode = h.otp.last!.code;
    await api.post('/api/v1/auth/password/forgot').send({ identifier: user.identifier });
    const newCode = h.otp.last!.code;
    if (oldCode !== newCode) {
      const stale = await api.post('/api/v1/auth/password/reset').send({
        identifier: user.identifier,
        code: oldCode,
        newPassword: 'a-brand-new-passphrase',
      });
      expect(stale.status).toBe(400);
    }
    await PasswordResetModel.updateMany(
      { user: user._id },
      { $set: { expiresAt: new Date(Date.now() - 1000), usedAt: null } },
    );
    const expired = await api
      .post('/api/v1/auth/password/reset')
      .send({ identifier: user.identifier, code: newCode, newPassword: 'a-brand-new-passphrase' });
    expect(expired.status).toBe(400);
  });

  it('does not exist for staff and gives no hint that it does not', async () => {
    const staff = await h.signUp('government_admin');
    const res = await api
      .post('/api/v1/auth/password/forgot')
      .send({ identifier: staff.identifier });
    expect(res.status).toBe(202);
    expect(h.otp.messages).toHaveLength(0);
  });

  it('survives a failing SMS provider without revealing that the account exists', async () => {
    const user = await h.signUp('citizen');
    const original = h.ctx.otpSender.send.bind(h.ctx.otpSender);
    h.ctx.otpSender.send = () => Promise.reject(new Error('provider down'));
    const res = await api
      .post('/api/v1/auth/password/forgot')
      .send({ identifier: user.identifier });
    h.ctx.otpSender.send = original;
    expect(res.status).toBe(202);
    expect(h.serverErrors.splice(0).join()).toContain('failed to deliver password reset code'); // logged, not surfaced
  });
});

describe('POST /auth/password/change', () => {
  it('requires the current password and signs out other sessions but not this one', async () => {
    const user = await h.signUp('citizen');
    const other = await api
      .post('/api/v1/auth/login')
      .send({ identifier: user.identifier, password: PASSWORD });

    const wrong = await api
      .post('/api/v1/auth/password/change')
      .set('Authorization', user.bearer)
      .send({ currentPassword: 'nope-nope-nope', newPassword: 'a-brand-new-passphrase' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.details[0].code).toBe('CURRENT_PASSWORD_INCORRECT');

    const ok = await api
      .post('/api/v1/auth/password/change')
      .set('Authorization', user.bearer)
      .send({ currentPassword: PASSWORD, newPassword: 'a-brand-new-passphrase' });
    expect(ok.status).toBe(200);
    expect((await api.get('/api/v1/me').set('Authorization', user.bearer)).status).toBe(200);
    expect(
      (
        await api
          .get('/api/v1/me')
          .set('Authorization', `Bearer ${other.body.data.tokens.accessToken}`)
      ).status,
    ).toBe(401);
  });

  it('forces staff with a temporary password to change it before anything else', async () => {
    const staff = await h.signUp('police_admin', { mustChangePassword: true });
    const blocked = await api.get('/api/v1/notifications').set('Authorization', staff.bearer);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');

    expect(
      (await api.get('/api/v1/me').set('Authorization', staff.bearer)).body.data.mustChangePassword,
    ).toBe(true);

    const tooShort = await api
      .post('/api/v1/auth/password/change')
      .set('Authorization', staff.bearer)
      .send({ currentPassword: PASSWORD, newPassword: 'only-10-chr' });
    expect(tooShort.status).toBe(400); // staff need 12+ characters
    const changed = await api
      .post('/api/v1/auth/password/change')
      .set('Authorization', staff.bearer)
      .send({ currentPassword: PASSWORD, newPassword: 'a-much-longer-staff-passphrase' });
    expect(changed.status).toBe(200);
    expect((await api.get('/api/v1/notifications').set('Authorization', staff.bearer)).status).toBe(
      200,
    );
  });

  it('refuses reusing the same password', async () => {
    const user = await h.signUp('citizen');
    const res = await api
      .post('/api/v1/auth/password/change')
      .set('Authorization', user.bearer)
      .send({ currentPassword: PASSWORD, newPassword: PASSWORD });
    expect(res.status).toBe(400);
  });
});

describe('rate limiting of authentication endpoints', () => {
  it('throttles repeated logins for one account without affecting other accounts or IP-wide traffic', async () => {
    const limited = createHarness({ rateLimit: { authMax: 3 } });
    for (let i = 0; i < 3; i++) {
      await limited.api
        .post('/api/v1/auth/login')
        .send({ identifier: '9841111111', password: 'wrong-password-1' });
    }
    const blocked = await limited.api
      .post('/api/v1/auth/login')
      .send({ identifier: '9841111111', password: 'wrong-password-1' });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    const otherAccount = await limited.api
      .post('/api/v1/auth/login')
      .send({ identifier: '9842222222', password: 'wrong-password-1' });
    expect(otherAccount.status).toBe(401);
  });
});
