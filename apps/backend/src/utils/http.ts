import type { Request, Response } from 'express';
import { z } from 'zod';

/** Standard success envelope: `{ success: true, data, meta? }`. */
export function sendSuccess(
  res: Response,
  data: unknown,
  options: { status?: number; meta?: unknown } = {},
): void {
  res.status(options.status ?? 200).json({
    success: true,
    data,
    ...(options.meta === undefined ? {} : { meta: options.meta }),
  });
}

/** 24-hex MongoDB ObjectId in a route parameter. Rejected before any query runs. */
export const objectIdSchema = z.string().regex(/^[a-f0-9]{24}$/i, 'must be a valid id');

export const idParamsSchema = z.object({ id: objectIdSchema });

/** Who/where a request came from, for sessions and audit entries. */
export function clientMeta(req: Request): { ip?: string; userAgent?: string; requestId: string } {
  const userAgent = req.get('user-agent');
  return {
    ...(req.ip ? { ip: req.ip } : {}),
    ...(userAgent ? { userAgent } : {}),
    requestId: req.id,
  };
}

/** Marks a response as sensitive so no browser or proxy caches it (tokens, temporary passwords). */
export function noStore(res: Response): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
}
