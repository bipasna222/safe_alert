import { Router, type RequestHandler } from 'express';
import type { ZodType } from 'zod';
import type { AppContext } from '../context.js';
import { createAuthenticate, requirePermission } from '../middleware/authenticate.js';
import { validate } from '../middleware/validate.js';
import type { Permission } from '../modules/auth/permissions.js';

/**
 * Route registry: ONE declaration per endpoint drives three things.
 *
 *   1. the Express route (rate limit → authenticate → permission → Zod validation → handler),
 *   2. the OpenAPI 3.1 document served at /api/v1/openapi.json and /api/docs,
 *   3. the generated security tests (every protected route must reject anonymous callers;
 *      every route must allow/deny each role exactly as the permission table says).
 *
 * Because the validation schemas ARE the documentation, the docs cannot drift from behaviour.
 */

export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

export type Access =
  /** No authentication. Must not return private data. */
  | { type: 'public' }
  /** Any signed-in user. `allowPasswordChangePending` lets forced-reset users call it. */
  | { type: 'authenticated'; allowPasswordChangePending?: boolean }
  /** Signed-in AND the role holds this permission (permissions.ts). */
  | { type: 'permission'; permission: Permission };

export interface ResponseSpec {
  description: string;
  /** Schema of the `data` field (wrapped in the success envelope automatically). */
  schema?: ZodType;
  /** `data` is an array of `schema` plus a `meta` pagination block. */
  paged?: boolean;
  /** Full example response body (use `okBody(...)`). */
  example?: unknown;
}

export interface HeaderDoc {
  name: string;
  description: string;
  required?: boolean;
  example?: string;
}

export interface RouteSpec {
  method: HttpMethod;
  /** Express-style path relative to /api/v1, e.g. `/reports/disaster/:id`. */
  path: string;
  operationId: string;
  summary: string;
  description?: string;
  tags: string[];
  access: Access;
  /** Per-route limiter (stricter than the global one). */
  rateLimit?: RequestHandler;
  /** Run the limiter after authentication so it can key on the user (default: before). */
  rateLimitAfterAuth?: boolean;
  request?: {
    params?: ZodType;
    query?: ZodType;
    body?: ZodType;
    /** Named request-body examples shown in Swagger UI. */
    bodyExamples?: Record<string, { summary: string; value: unknown }>;
    headers?: HeaderDoc[];
  };
  responses: Record<number, ResponseSpec>;
  handler: RequestHandler;
}

export class RouteRegistry {
  readonly routes: RouteSpec[] = [];

  add(spec: RouteSpec): void {
    const duplicate = this.routes.find(
      (route) =>
        route.operationId === spec.operationId ||
        (route.method === spec.method && route.path === spec.path),
    );
    if (duplicate)
      throw new Error(
        `Duplicate route or operationId: ${spec.method} ${spec.path} / ${spec.operationId}`,
      );
    this.routes.push(spec);
  }

  addAll(specs: RouteSpec[]): void {
    for (const spec of specs) this.add(spec);
  }

  /** Mounts every registered route on a router, building the standard middleware chain. */
  mount(ctx: AppContext): Router {
    const router = Router();
    const strictAuth = createAuthenticate(ctx);
    const lenientAuth = createAuthenticate(ctx, { allowPasswordChangePending: true });

    for (const spec of this.routes) {
      const chain: RequestHandler[] = [];
      if (spec.rateLimit && !spec.rateLimitAfterAuth) chain.push(spec.rateLimit);

      if (spec.access.type === 'authenticated') {
        chain.push(spec.access.allowPasswordChangePending ? lenientAuth : strictAuth);
      } else if (spec.access.type === 'permission') {
        chain.push(strictAuth, requirePermission(spec.access.permission));
      }

      if (spec.rateLimit && spec.rateLimitAfterAuth) chain.push(spec.rateLimit);

      if (spec.request?.params || spec.request?.query || spec.request?.body) {
        chain.push(
          validate({
            ...(spec.request.params ? { params: spec.request.params } : {}),
            ...(spec.request.query ? { query: spec.request.query } : {}),
            ...(spec.request.body ? { body: spec.request.body } : {}),
          }),
        );
      }
      chain.push(spec.handler);
      router[spec.method](spec.path, ...chain);
    }
    return router;
  }
}
