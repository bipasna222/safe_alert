import { z } from 'zod';

/** Shared response shapes used by the OpenAPI document and by tests that verify responses. */

export const errorEnvelopeSchema = z
  .object({
    success: z.literal(false),
    error: z.object({
      code: z.string().meta({ example: 'VALIDATION_FAILED' }),
      message: z.string(),
      details: z.unknown().optional(),
      requestId: z.string().meta({ example: '3f1c6a52-0f6e-4a3a-9d7e-3b6f3d1f6a11' }),
    }),
  })
  .meta({ id: 'ErrorEnvelope' });

export const pageMetaSchema = z
  .object({
    limit: z.number().int().meta({ example: 20 }),
    count: z.number().int().meta({ example: 20 }),
    hasMore: z.boolean(),
    nextCursor: z
      .string()
      .nullable()
      .meta({ description: 'Pass as `cursor` to get the next page' }),
    sortBy: z.string(),
    order: z.enum(['asc', 'desc']),
    total: z.number().int().optional().meta({ description: 'Only when `withTotal=true`' }),
  })
  .meta({ id: 'PageMeta' });

export const successEnvelope = <T extends z.ZodType>(data: T) =>
  z.object({ success: z.literal(true), data });

export const pagedEnvelope = <T extends z.ZodType>(item: T) =>
  z.object({ success: z.literal(true), data: z.array(item), meta: pageMetaSchema });

/** Builds the exact JSON body a success response has, for use as an example. */
export const okBody = (data: unknown, meta?: unknown) => ({
  success: true,
  data,
  ...(meta === undefined ? {} : { meta }),
});

export const isoDate = z
  .string()
  .meta({ format: 'date-time', example: '2026-12-29T10:15:00.000Z' });
export const objectId = z
  .string()
  .meta({ example: '6772a1f2c4e1b2a3d4e5f601', description: 'MongoDB ObjectId' });

/** GeoJSON point as returned by the API. */
export const geoPointSchema = z
  .object({
    type: z.literal('Point'),
    coordinates: z.tuple([z.number(), z.number()]).meta({ description: '[longitude, latitude]' }),
  })
  .meta({ id: 'GeoPoint', example: { type: 'Point', coordinates: [85.324, 27.7172] } });

export const mediaItemSchema = z
  .object({
    kind: z.enum(['image', 'video', 'audio']),
    publicId: z.string(),
    secureUrl: z.string(),
    format: z.string().optional(),
    bytes: z.number().optional(),
    durationSeconds: z.number().optional(),
  })
  .meta({ id: 'MediaItem' });
