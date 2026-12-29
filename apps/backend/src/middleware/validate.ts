import type { Request, RequestHandler } from 'express';
import type { ZodType, z } from 'zod';
import { ValidationError } from '../errors/AppError.js';

/**
 * Zod request validation.
 *
 * Express 5 exposes `req.query` as a read-only getter, so parsed (coerced, defaulted,
 * stripped) values are stored on `req.validated` instead of being written back. Handlers must
 * read from `req.validated`, never from the raw `req.body/query/params`.
 */

type Location = 'body' | 'query' | 'params';

export interface RequestSchemas {
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
}

declare module 'express-serve-static-core' {
  interface Request {
    validated?: Partial<Record<Location, unknown>>;
  }
}

export interface ValidationIssueDetail {
  location: Location;
  path: string;
  message: string;
  code: string;
}

export function validate(schemas: RequestSchemas): RequestHandler {
  return (req, _res, next) => {
    const validated: Partial<Record<Location, unknown>> = {};
    const problems: ValidationIssueDetail[] = [];

    for (const location of ['params', 'query', 'body'] as const) {
      const schema = schemas[location];
      if (!schema) continue;
      const result = schema.safeParse(req[location] ?? {});
      if (result.success) {
        validated[location] = result.data;
      } else {
        for (const issue of result.error.issues) {
          problems.push({
            location,
            path: issue.path.join('.'),
            message: issue.message,
            code: issue.code,
          });
        }
      }
    }

    if (problems.length > 0) {
      next(new ValidationError('Request validation failed', problems));
      return;
    }
    req.validated = validated;
    next();
  };
}

/** Typed accessor for validated input, e.g. `getValidated<typeof listQuery>(req, 'query')`. */
export function getValidated<S extends ZodType>(req: Request, location: Location): z.output<S> {
  const value = req.validated?.[location];
  if (value === undefined) {
    throw new Error(`No validated ${location}: add validate({ ${location}: schema }) to the route`);
  }
  return value as z.output<S>;
}
