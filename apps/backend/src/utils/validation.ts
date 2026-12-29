import { z } from 'zod';
import { checkPointCoordinates, validatePolygonalGeometry, type PolygonalGeometry } from './geo.js';
import { E164_PATTERN, normalizePhone } from './phone.js';
import { LOCATION_SOURCES } from '../modules/reports/disasterReport.model.js';
import {
  CITIZEN_PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
  isCommonPassword,
} from '../modules/auth/password.service.js';

/** Zod building blocks shared by several modules. All object schemas built from them are strict. */

export const objectIdString = z
  .string()
  .regex(/^[a-f0-9]{24}$/i, 'must be a valid id')
  .meta({ example: '6772a1f2c4e1b2a3d4e5f601' });

export const phoneSchema = z
  .string()
  .trim()
  .min(7)
  .max(25)
  .transform((value) => normalizePhone(value))
  .refine(
    (value) => E164_PATTERN.test(value),
    'must be a valid phone number, e.g. 9841234567 or +9779841234567',
  )
  .meta({ example: '9841234567', description: 'Nepali mobile numbers may omit +977' });

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email())
  .meta({ example: 'name@example.np' });

/** Password for citizens (staff length rules are applied in the service, by role). */
export const passwordSchema = z
  .string()
  .min(CITIZEN_PASSWORD_MIN_LENGTH)
  .max(PASSWORD_MAX_LENGTH)
  .refine((value) => !isCommonPassword(value), 'is too common')
  .meta({
    example: 'correct-horse-battery',
    description: `At least ${CITIZEN_PASSWORD_MIN_LENGTH} characters (staff: 12)`,
  });

export const languageSchema = z.enum(['ne', 'en']);

export const homeAreaSchema = z
  .object({
    districtCode: z.string().trim().min(1).max(20).optional(),
    municipalityCode: z.string().trim().min(1).max(20).optional(),
  })
  .strict();

/**
 * Where an incident is, as reported by the client. This is a single POINT with an accuracy
 * radius — never an affected area (SRS GR-1…GR-4).
 */
export const incidentLocationInputSchema = z
  .object({
    longitude: z.number().meta({ example: 85.324 }),
    latitude: z.number().meta({ example: 27.7172 }),
    accuracyMeters: z.number().min(0).max(100_000).optional().meta({ example: 12 }),
    source: z.enum(LOCATION_SOURCES).default('gps'),
    address: z
      .string()
      .trim()
      .min(1)
      .max(250)
      .optional()
      .meta({ example: 'Near Bagbazar bus stop' }),
  })
  .strict()
  .superRefine((value, ctx) => {
    const problem = checkPointCoordinates([value.longitude, value.latitude]);
    if (problem) ctx.addIssue({ code: 'custom', path: ['longitude'], message: problem });
  });

export type IncidentLocationInput = z.output<typeof incidentLocationInputSchema>;

export const mediaInputSchema = z
  .object({
    kind: z.enum(['image', 'video', 'audio']),
    publicId: z.string().trim().min(1).max(255),
    secureUrl: z
      .string()
      .trim()
      .max(2048)
      .regex(/^https:\/\/res\.cloudinary\.com\//, 'must be an https://res.cloudinary.com URL'),
    format: z.string().trim().max(10).optional(),
    bytes: z.number().int().positive().optional(),
    durationSeconds: z.number().min(0).optional(),
  })
  .strict();

export const idempotencyKeySchema = z.string().trim().min(8).max(100);

/** Splits "9841234567" / "+977…" / "a@b.np" into a lookup filter for the users collection. */
export function identifierFilter(identifier: string): { email: string } | { phone: string } {
  const trimmed = identifier.trim();
  return trimmed.includes('@')
    ? { email: trimmed.toLowerCase() }
    : { phone: normalizePhone(trimmed) };
}

/**
 * A Polygon/MultiPolygon supplied by an official (station jurisdiction, hazard zone). Every
 * structural problem is reported at once: open rings, self-intersections, positions outside
 * Nepal, too many vertices, holes outside their ring. The result is typed `PolygonalGeometry`.
 */
export const polygonalGeometryInputSchema = z
  .object({ type: z.enum(['Polygon', 'MultiPolygon']), coordinates: z.array(z.unknown()).min(1) })
  .strict()
  .superRefine((value, ctx) => {
    for (const message of validatePolygonalGeometry(value).errors)
      ctx.addIssue({ code: 'custom', message });
  })
  // Structure was verified just above, so the loose Zod output can be narrowed safely.
  .transform((value) => value as unknown as PolygonalGeometry);
