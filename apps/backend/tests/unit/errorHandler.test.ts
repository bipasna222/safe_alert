import { describe, expect, it } from 'vitest';
import { normalizeError } from '../../src/middleware/errorHandler.js';
import { ConflictError, ValidationError } from '../../src/errors/AppError.js';
import { decodeCursor, encodeCursor } from '../../src/utils/pagination.js';

describe('normalizeError', () => {
  it('passes AppErrors through', () => {
    const result = normalizeError(new ConflictError('nope', 'INVALID_TRANSITION', { from: 'a' }));
    expect(result).toMatchObject({
      status: 409,
      code: 'INVALID_TRANSITION',
      details: { from: 'a' },
    });
  });

  it('maps duplicate keys to 409 without echoing the duplicate value', () => {
    const result = normalizeError({
      code: 11000,
      keyPattern: { phone: 1 },
      keyValue: { phone: '+9779841234567' },
    });
    expect(result.status).toBe(409);
    expect(result.code).toBe('DUPLICATE_RESOURCE');
    expect(JSON.stringify(result)).not.toContain('+977');
  });

  it('maps Mongoose validation errors to 422 with per-field details', () => {
    const result = normalizeError({
      name: 'ValidationError',
      errors: { email: { path: 'email', message: 'email is not valid', kind: 'regexp' } },
    });
    expect(result).toMatchObject({ status: 422, code: 'ENTITY_INVALID' });
  });

  it('maps cast errors, version conflicts and database outages', () => {
    expect(normalizeError({ name: 'CastError', path: '_id' }).status).toBe(400);
    expect(normalizeError({ name: 'VersionError' }).code).toBe('CONFLICT_STATE');
    expect(normalizeError({ name: 'MongooseServerSelectionError' }).status).toBe(503);
  });

  it('hides unknown errors behind a generic 500', () => {
    const result = normalizeError(new Error('connection string mongodb://user:secret@host'));
    expect(result).toMatchObject({ status: 500, code: 'INTERNAL_ERROR' });
    expect(result.message).not.toContain('secret');
  });
});

describe('pagination cursors', () => {
  const sort = { sortBy: 'createdAt', order: 'desc' as const };

  it('round-trips', () => {
    const cursor = encodeCursor({
      s: 'createdAt',
      o: 'desc',
      v: { t: 'date', v: new Date(0).toISOString() },
      id: 'a'.repeat(24),
    });
    expect(decodeCursor(cursor, sort).id).toBe('a'.repeat(24));
  });

  it('rejects garbage, tampered and mismatched cursors', () => {
    expect(() => decodeCursor('not-a-cursor', sort)).toThrow(ValidationError);
    const tampered = encodeCursor({
      s: 'createdAt',
      o: 'desc',
      v: { t: 'date', v: 'x' },
      id: 'zz',
    });
    expect(() => decodeCursor(tampered, sort)).toThrow(ValidationError);
    const otherSort = encodeCursor({
      s: 'priority',
      o: 'desc',
      v: { t: 'string', v: 'x' },
      id: 'a'.repeat(24),
    });
    expect(() => decodeCursor(otherSort, sort)).toThrow(ValidationError);
  });
});
