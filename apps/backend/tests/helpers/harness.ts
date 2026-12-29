import { pino } from 'pino';
import { afterEach } from 'vitest';
import request from 'supertest';
import type { Types } from 'mongoose';
import { createApplication } from '../../src/app.js';
import type { OtpMessage, OtpSender } from '../../src/modules/auth/otp.sender.js';
import type { UserRole } from '../../src/modules/users/user.constants.js';
import { UserModel } from '../../src/modules/users/user.model.js';
import { GovernmentAuthorityModel } from '../../src/modules/government/governmentAuthority.model.js';
import { PoliceOfficerModel } from '../../src/modules/police/policeOfficer.model.js';
import { PoliceStationModel } from '../../src/modules/police/policeStation.model.js';
import { testConfig, type TestConfigOverrides } from './factories.js';
import type { PushSender } from '../../src/modules/push/push.sender.js';
import type { RealtimeHub } from '../../src/modules/realtime/realtime.hub.js';

export interface HarnessOptions {
  /** Enables push with this sender (default: push disabled, as PUSH_PROVIDER=disabled). */
  pushSender?: PushSender;
  realtime?: RealtimeHub;
  /** Server clock (default: real time). */
  now?: () => Date;
}

/** Captures one-time codes instead of sending them, so tests can complete the reset flow. */
export class CapturingOtpSender implements OtpSender {
  readonly messages: OtpMessage[] = [];
  send(message: OtpMessage): Promise<void> {
    this.messages.push(message);
    return Promise.resolve();
  }
  get last(): OtpMessage | undefined {
    return this.messages[this.messages.length - 1];
  }
}

export interface TestUser {
  id: string;
  _id: Types.ObjectId;
  role: UserRole;
  /** Phone for citizens, e-mail for staff. */
  identifier: string;
  password: string;
  accessToken: string;
  refreshToken: string;
  /** `Authorization` header value. */
  bearer: string;
}

let counter = 0;
export const PASSWORD = 'correct-horse-battery-staple';

export function createHarness(overrides: TestConfigOverrides = {}, options: HarnessOptions = {}) {
  const otp = new CapturingOtpSender();
  // Anything the server logs at error level (an unexpected 500, a swallowed timeline write, …)
  // is collected, and the test fails if any appear — silent failures must not pass tests.
  const serverErrors: string[] = [];
  const logger = pino(
    { level: 'error' },
    { write: (line: string) => void serverErrors.push(line) },
  );
  afterEach(() => {
    const lines = serverErrors.splice(0);
    if (lines.length > 0)
      throw new Error(`The server logged errors during the test:\n${lines.join('\n')}`);
  });
  const application = createApplication({
    config: testConfig(overrides),
    logger,
    checkDatabase: async () => true,
    otpSender: otp,
    // Pushes are sent only when a test drains the queue, so assertions are deterministic.
    autoDispatch: false,
    ...(options.pushSender ? { pushSender: options.pushSender } : {}),
    ...(options.realtime ? { realtime: options.realtime } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
  const api = request(application.app);
  const { ctx } = application;

  /** Creates a user directly in the database with a real bcrypt hash, then signs in via the API. */
  async function signUp(
    role: UserRole,
    options: {
      password?: string;
      displayName?: string;
      mustChangePassword?: boolean;
      stationIds?: Types.ObjectId[];
      dutyStatus?: 'on_duty' | 'off_duty';
    } = {},
  ): Promise<TestUser> {
    counter += 1;
    const password = options.password ?? PASSWORD;
    const passwordHash = await ctx.passwords.hash(password);
    const isCitizen = role === 'citizen';
    const identifier = isCitizen
      ? `+97798${String(10_000_000 + counter)}`
      : `${role}.${counter}@safealert.test`;
    const user = await UserModel.create({
      role,
      passwordHash,
      displayName: options.displayName ?? `${role} ${counter}`,
      ...(isCitizen ? { phone: identifier } : { email: identifier }),
      ...(options.mustChangePassword ? { mustChangePassword: true } : {}),
    });

    if (role === 'government_admin' || role === 'government_verifier') {
      await GovernmentAuthorityModel.create({
        user: user._id,
        authorityName: 'Test Authority',
        level: 'district',
        designation: 'Officer',
      });
    }
    if (role === 'police_admin' || role === 'dispatcher' || role === 'police_officer') {
      const stationIds = options.stationIds ?? [(await defaultStation())._id];
      await PoliceOfficerModel.create({
        user: user._id,
        stationIds,
        badgeNumber: `B-${counter}`,
        dutyStatus: options.dutyStatus ?? 'off_duty',
        ...(options.dutyStatus === 'on_duty'
          ? { lastLocation: { type: 'Point', coordinates: [85.32, 27.7] } }
          : {}),
      });
    }
    return signIn(user._id, role, identifier, password);
  }

  async function signIn(
    _id: Types.ObjectId,
    role: UserRole,
    identifier: string,
    password: string,
  ): Promise<TestUser> {
    const isCitizen = role === 'citizen';
    const res = await api
      .post(isCitizen ? '/api/v1/auth/login' : '/api/v1/auth/staff/login')
      .send(isCitizen ? { identifier, password } : { email: identifier, password });
    if (res.status !== 200)
      throw new Error(`test sign-in failed: ${res.status} ${JSON.stringify(res.body)}`);
    const tokens = res.body.data.tokens as { accessToken: string; refreshToken: string };
    return {
      id: String(_id),
      _id,
      role,
      identifier,
      password,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      bearer: `Bearer ${tokens.accessToken}`,
    };
  }

  /** One station shared by police users of a test unless they ask for others. */
  async function defaultStation() {
    return (
      (await PoliceStationModel.findOne({ code: 'TEST-DEFAULT' })) ??
      PoliceStationModel.create({
        name: 'Default Test Station',
        code: 'TEST-DEFAULT',
        districtCode: 'KTM',
        location: { type: 'Point', coordinates: [85.32, 27.7] },
      })
    );
  }

  /** Authenticated request helpers: `as(user).post('/reports/disaster', body)`. */
  function as(user: TestUser | undefined) {
    const withAuth = <T extends request.Test>(test: T): T =>
      user ? test.set('Authorization', user.bearer) : test;
    return {
      get: (path: string) => withAuth(api.get(`/api/v1${path}`)),
      post: (path: string, body: object = {}) => withAuth(api.post(`/api/v1${path}`)).send(body),
      put: (path: string, body: object = {}) => withAuth(api.put(`/api/v1${path}`)).send(body),
      patch: (path: string, body: object = {}) => withAuth(api.patch(`/api/v1${path}`)).send(body),
      delete: (path: string) => withAuth(api.delete(`/api/v1${path}`)),
    };
  }

  return { ...application, otp, api, as, signUp, signIn, defaultStation, serverErrors };
}

export type Harness = ReturnType<typeof createHarness>;
