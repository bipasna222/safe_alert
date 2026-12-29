import { randomBytes } from 'node:crypto';
import { Types } from 'mongoose';
import type { AppConfig } from '../../src/config/env.js';
import { UserModel } from '../../src/modules/users/user.model.js';
import type { UserRole } from '../../src/modules/users/user.constants.js';
import { PoliceStationModel } from '../../src/modules/police/policeStation.model.js';
import {
  AffectedAreaModel,
  type IAffectedArea,
} from '../../src/modules/zones/affectedArea.model.js';
import type { PolygonalGeometry } from '../../src/utils/geo.js';

/** Syntactically valid bcrypt-shaped hash for model tests that never log in. */
export const FAKE_BCRYPT_HASH = `$2b$12$${'a'.repeat(53)}`;

const unique = () => randomBytes(4).toString('hex');

export const TEST_JWT_SECRET = 'test-secret-test-secret-test-secret-0123456789';

export interface TestConfigOverrides {
  http?: Partial<Omit<AppConfig['http'], 'rateLimit'>>;
  rateLimit?: Partial<AppConfig['http']['rateLimit']>;
  auth?: Partial<AppConfig['auth']>;
  docsEnabled?: boolean;
  push?: Partial<AppConfig['push']>;
}

export const testConfig = (overrides: TestConfigOverrides = {}): AppConfig => ({
  env: 'test',
  isProduction: false,
  port: 0,
  logLevel: 'silent',
  mongo: { uri: 'mongodb://unused', autoIndex: false },
  http: {
    corsOrigins: ['https://police.example.test'],
    trustProxy: false,
    bodyLimit: '100kb',
    ...overrides.http,
    rateLimit: {
      windowMs: 60_000,
      max: 100_000,
      authMax: 100_000,
      reportMax: 100_000,
      ...overrides.rateLimit,
    },
  },
  auth: {
    jwtSecret: TEST_JWT_SECRET,
    accessTtlSeconds: 900,
    refreshTtlCitizenSeconds: 30 * 24 * 3600,
    refreshTtlStaffSeconds: 12 * 3600,
    bcryptCost: 4, // fastest legal cost; production requires >= 12
    otpDelivery: 'log',
    ...overrides.auth,
  },
  push: {
    provider: 'disabled',
    iosCriticalAlertsEntitled: false,
    maxAttempts: 5,
    ...overrides.push,
  },
  docsEnabled: overrides.docsEnabled ?? true,
});

export async function createCitizen(overrides: Record<string, unknown> = {}) {
  return UserModel.create({
    role: 'citizen',
    phone: `+97798${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
    passwordHash: FAKE_BCRYPT_HASH,
    displayName: 'Test Citizen',
    ...overrides,
  });
}

export async function createStaff(
  role: Exclude<UserRole, 'citizen'>,
  overrides: Record<string, unknown> = {},
) {
  return UserModel.create({
    role,
    email: `${role}.${unique()}@safealert.test`,
    passwordHash: FAKE_BCRYPT_HASH,
    displayName: `Test ${role}`,
    ...overrides,
  });
}

/** Axis-aligned square around a centre point in Kathmandu valley (≈ 4.4 km × 4.4 km). */
export function square(centerLng = 85.32, centerLat = 27.7, halfSide = 0.02): PolygonalGeometry {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [centerLng - halfSide, centerLat - halfSide],
        [centerLng + halfSide, centerLat - halfSide],
        [centerLng + halfSide, centerLat + halfSide],
        [centerLng - halfSide, centerLat + halfSide],
        [centerLng - halfSide, centerLat - halfSide],
      ],
    ],
  };
}

export async function createStation(overrides: Record<string, unknown> = {}) {
  return PoliceStationModel.create({
    name: 'Test Station',
    code: `TS-${unique().toUpperCase()}`,
    districtCode: 'KTM',
    location: { type: 'Point', coordinates: [85.32, 27.7] },
    ...overrides,
  });
}

/**
 * Creates an area and walks it through the real workflow to `approved`
 * (draft → pending_approval → approved), with a different approver.
 */
export async function createApprovedArea(
  overrides: Partial<
    Pick<
      IAffectedArea,
      'title' | 'hazardType' | 'severity' | 'geometry' | 'validFrom' | 'validUntil'
    >
  > = {},
) {
  const drafter = await createStaff('government_verifier');
  const approver = await createStaff('government_admin');
  const area = await AffectedAreaModel.create({
    title: overrides.title ?? 'Flood zone',
    hazardType: overrides.hazardType ?? 'flood',
    severity: overrides.severity ?? 'high',
    geometry: overrides.geometry ?? square(),
    draftedBy: drafter._id,
  });
  area.status = 'pending_approval';
  area.validFrom = overrides.validFrom ?? new Date(Date.now() - 60_000);
  area.validUntil = overrides.validUntil ?? new Date(Date.now() + 24 * 3600_000);
  await area.save();
  area.status = 'approved';
  area.approvedBy = approver._id;
  area.approvedAt = new Date();
  await area.save();
  return { area, drafter, approver };
}

export const newId = () => new Types.ObjectId();
