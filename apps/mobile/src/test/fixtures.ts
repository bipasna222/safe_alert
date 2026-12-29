import type { AppNotification, DisasterReport, PoliceReport, Profile, Zone } from '@/api';

/** Response bodies shaped like the backend DTOs (apps/backend/src/modules/**\/*.dto.ts). */

let seq = 0;
/** A valid 24-hex ObjectId, unique per call. */
export const objectId = () => (++seq).toString(16).padStart(24, '0');

export function profile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: objectId(),
    role: 'citizen',
    displayName: 'Sita Sharma',
    phone: '+9779841234567',
    phoneVerified: false,
    pseudonym: 'Citizen-7F3K2',
    language: 'en',
    mustChangePassword: false,
    createdAt: '2026-12-01T08:00:00.000Z',
    ...overrides,
  };
}

export function tokens(n = 1) {
  return { accessToken: `access-${n}`, refreshToken: `refresh-${n}`, tokenType: 'Bearer', expiresIn: 900 };
}

export function disasterReport(overrides: Partial<DisasterReport> = {}): DisasterReport {
  return {
    id: objectId(),
    kind: 'disaster',
    category: 'flood',
    description: 'River overflowing near the bridge',
    incidentLocation: { type: 'Point', coordinates: [85.324, 27.7172] },
    accuracyMeters: 12,
    locationSource: 'gps',
    media: [],
    status: 'received',
    canCancel: true,
    canRespond: false,
    createdAt: '2026-12-20T10:00:00.000Z',
    updatedAt: '2026-12-20T10:00:00.000Z',
    ...overrides,
  };
}

export function policeReport(overrides: Partial<PoliceReport> = {}): PoliceReport {
  return {
    id: objectId(),
    kind: 'police',
    caseNumber: 'PC-2026-000123',
    category: 'theft',
    isSos: false,
    description: 'Bike stolen',
    incidentLocation: { type: 'Point', coordinates: [85.31, 27.7] },
    locationSource: 'manual',
    media: [],
    status: 'received',
    createdAt: '2026-12-21T10:00:00.000Z',
    updatedAt: '2026-12-21T10:00:00.000Z',
    ...overrides,
  };
}

export function notification(overrides: Partial<AppNotification> = {}): AppNotification {
  return {
    id: objectId(),
    type: 'report_status',
    priority: 'normal',
    audience: 'not_applicable',
    title: 'Report update',
    body: 'Your report is under review.',
    createdAt: '2026-12-22T10:00:00.000Z',
    ...overrides,
  };
}

export function zone(overrides: Partial<Zone> = {}): Zone {
  return {
    id: objectId(),
    title: 'Bagmati riverbank flood zone',
    hazardType: 'flood',
    severity: 'high',
    geometry: { type: 'Polygon', coordinates: [] },
    validFrom: '2026-12-20T00:00:00.000Z',
    validUntil: '2026-12-31T00:00:00.000Z',
    approvedAt: '2026-12-20T00:00:00.000Z',
    ...overrides,
  };
}

export const pageMeta = (count: number, nextCursor: string | null = null) => ({ limit: 20, count, hasMore: nextCursor !== null, nextCursor });
