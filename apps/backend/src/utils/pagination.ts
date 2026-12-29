import type { Model, QueryFilter, Require_id } from 'mongoose';
import { Types, trusted } from 'mongoose';
import { z } from 'zod';
import { ValidationError } from '../errors/AppError.js';

/**
 * Keyset (cursor) pagination with filtering and sorting.
 *
 * Why cursors instead of page numbers: the lists in SafeAlert (dispatch queues, verification
 * queues, notifications) change constantly. Offset pagination skips or repeats rows when new
 * items arrive mid-scroll; a cursor on `(sortField, _id)` is stable and stays fast on deep
 * pages because it is a range scan on an index, not a `skip()`.
 *
 * Contract: sort fields must be top-level, always present (required) and indexed. `_id` is
 * always the tiebreaker, so ordering is total and no row is lost or duplicated.
 */

export const DEFAULT_PAGE_LIMIT = 20;
export const MAX_PAGE_LIMIT = 100;

export type SortOrder = 'asc' | 'desc';

export interface PageParams {
  limit: number;
  cursor?: string | undefined;
  sortBy: string;
  order: SortOrder;
  withTotal: boolean;
}

export interface Page<T> {
  items: T[];
  meta: {
    limit: number;
    count: number;
    hasMore: boolean;
    nextCursor: string | null;
    sortBy: string;
    order: SortOrder;
    /** Present only when `withTotal=true` was requested (it costs an extra count query). */
    total?: number;
  };
}

/**
 * Builds the Zod schema for list-query parameters of one resource.
 * `sortable` is an allow-list: anything else is rejected, so users cannot sort on
 * unindexed or private fields.
 */
export function paginationQuerySchema<const S extends readonly [string, ...string[]]>(
  sortable: S,
  defaults: { sortBy: S[number]; order: SortOrder },
) {
  return z.object({
    limit: z.coerce.number().int().min(1).max(MAX_PAGE_LIMIT).default(DEFAULT_PAGE_LIMIT),
    cursor: z.string().min(1).max(600).optional(),
    sortBy: z.enum(sortable).default(defaults.sortBy),
    order: z.enum(['asc', 'desc']).default(defaults.order),
    withTotal: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
  });
}

// ---------------------------------------------------------------------------------------------
// Cursor encoding
// ---------------------------------------------------------------------------------------------

type CursorValue =
  | { t: 'date'; v: string }
  | { t: 'number'; v: number }
  | { t: 'string'; v: string }
  | { t: 'oid'; v: string };

interface CursorPayload {
  s: string; // sortBy the cursor was issued for
  o: SortOrder;
  v: CursorValue;
  id: string;
}

function toCursorValue(value: unknown): CursorValue {
  if (value instanceof Date) return { t: 'date', v: value.toISOString() };
  if (typeof value === 'number' && Number.isFinite(value)) return { t: 'number', v: value };
  if (typeof value === 'string') return { t: 'string', v: value };
  if (value instanceof Types.ObjectId) return { t: 'oid', v: value.toHexString() };
  throw new Error('Sort field must hold a date, number, string or ObjectId in every document');
}

function fromCursorValue(value: CursorValue): Date | number | string | Types.ObjectId {
  switch (value.t) {
    case 'date':
      return new Date(value.v);
    case 'oid':
      return new Types.ObjectId(value.v);
    default:
      return value.v;
  }
}

export function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

export function decodeCursor(
  cursor: string,
  expected: { sortBy: string; order: SortOrder },
): CursorPayload {
  const invalid = () =>
    new ValidationError('Invalid pagination cursor', [
      { path: 'cursor', message: 'Invalid cursor' },
    ]);
  let payload: CursorPayload;
  try {
    payload = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as CursorPayload;
  } catch {
    throw invalid();
  }
  const valid =
    typeof payload === 'object' &&
    payload !== null &&
    typeof payload.s === 'string' &&
    (payload.o === 'asc' || payload.o === 'desc') &&
    typeof payload.id === 'string' &&
    Types.ObjectId.isValid(payload.id) &&
    typeof payload.v === 'object' &&
    payload.v !== null &&
    ['date', 'number', 'string', 'oid'].includes(payload.v.t);
  if (!valid) throw invalid();
  // A cursor is only meaningful for the exact sort it was created with.
  if (payload.s !== expected.sortBy || payload.o !== expected.order) throw invalid();
  if (payload.v.t === 'date' && Number.isNaN(new Date(payload.v.v).getTime())) throw invalid();
  if (payload.v.t === 'oid' && !Types.ObjectId.isValid(payload.v.v)) throw invalid();
  return payload;
}

// ---------------------------------------------------------------------------------------------
// Query execution
// ---------------------------------------------------------------------------------------------

export interface PaginateOptions {
  /** Mongo projection. Use it to keep private fields out of list payloads. */
  select?: Record<string, 0 | 1>;
}

export async function paginate<TDoc>(
  model: Model<TDoc>,
  filter: QueryFilter<TDoc>,
  params: PageParams,
  options: PaginateOptions = {},
): Promise<Page<Require_id<TDoc>>> {
  const direction = params.order === 'asc' ? 1 : -1;
  const comparator = direction === 1 ? '$gt' : '$lt';

  let effectiveFilter: QueryFilter<TDoc> = filter;
  if (params.cursor) {
    const cursor = decodeCursor(params.cursor, { sortBy: params.sortBy, order: params.order });
    const id = new Types.ObjectId(cursor.id);
    // `trusted()` marks these operator objects as server-built, so the global sanitizeFilter
    // (which neutralises `$` operators coming from user input) leaves them intact. The values
    // inside come from a decoded and type-checked cursor, never raw input.
    const after =
      params.sortBy === '_id'
        ? { _id: trusted({ [comparator]: id }) }
        : {
            $or: [
              { [params.sortBy]: trusted({ [comparator]: fromCursorValue(cursor.v) }) },
              { [params.sortBy]: fromCursorValue(cursor.v), _id: trusted({ [comparator]: id }) },
            ],
          };
    effectiveFilter = { $and: [filter, after] };
  }

  const sort: Record<string, 1 | -1> = { [params.sortBy]: direction };
  if (params.sortBy !== '_id') sort._id = direction;

  const query = model
    .find(effectiveFilter, options.select)
    .sort(sort)
    .limit(params.limit + 1);
  const rows = await query.lean<Require_id<TDoc>[]>();

  const hasMore = rows.length > params.limit;
  const items = hasMore ? rows.slice(0, params.limit) : rows;
  const last = items[items.length - 1] as (Require_id<TDoc> & Record<string, unknown>) | undefined;

  const nextCursor =
    hasMore && last
      ? encodeCursor({
          s: params.sortBy,
          o: params.order,
          v: toCursorValue(params.sortBy === '_id' ? last._id : last[params.sortBy]),
          id: String(last._id),
        })
      : null;

  const meta: Page<Require_id<TDoc>>['meta'] = {
    limit: params.limit,
    count: items.length,
    hasMore,
    nextCursor,
    sortBy: params.sortBy,
    order: params.order,
  };
  if (params.withTotal) meta.total = await model.countDocuments(filter);

  return { items, meta };
}
