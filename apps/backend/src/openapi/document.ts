import { z, type ZodType } from 'zod';
import { rolesWithPermission } from '../modules/auth/permissions.js';
import { errorEnvelopeSchema, pagedEnvelope, successEnvelope } from './schemas.js';
import type { ResponseSpec, RouteRegistry, RouteSpec } from './registry.js';

/**
 * Builds the OpenAPI 3.1 document from the route registry.
 *
 * Request schemas are rendered from their INPUT side (what a client sends, before coercion /
 * transforms) and response schemas from their OUTPUT side.
 */

type Json = Record<string, unknown>;

const TAG_DESCRIPTIONS: Record<string, string> = {
  Auth: 'Registration, login, token refresh, logout and password management.',
  Profile: 'The signed-in user’s own profile and devices (FCM tokens).',
  'Disaster reports': 'Citizen disaster reports and their status.',
  'Police reports': 'Citizen police/incident reports and SOS, and their status.',
  'Government verification':
    'Verification queue for disaster reports (Government Admin, Verifier).',
  'Police cases':
    'Dispatch queue, assignment and case lifecycle (Police Admin, Dispatcher, Officer).',
  Officers: 'Officer availability and duty status.',
  Stations: 'Police stations.',
  Staff: 'Secure provisioning and management of government and police staff accounts.',
  Notifications: 'The signed-in user’s notifications.',
  Audit: 'Audit log of sensitive actions.',
  Zones: 'Public, approved danger zones.',
  Health: 'Liveness and readiness probes.',
};

function jsonSchema(schema: ZodType, io: 'input' | 'output', defs: Record<string, Json>): Json {
  const generated = z.toJSONSchema(schema, {
    io,
    unrepresentable: 'any',
    target: 'draft-2020-12',
  }) as Json;
  delete generated.$schema;
  const nested = generated.$defs as Record<string, Json> | undefined;
  if (nested) {
    Object.assign(defs, nested);
    delete generated.$defs;
  }
  return generated;
}

const toOpenApiPath = (path: string): string => path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');

function parametersFrom(
  schema: ZodType | undefined,
  location: 'path' | 'query',
  defs: Record<string, Json>,
): Json[] {
  if (!schema) return [];
  const objectSchema = jsonSchema(schema, 'input', defs);
  const properties = (objectSchema.properties ?? {}) as Record<string, Json>;
  const required = new Set((objectSchema.required as string[] | undefined) ?? []);
  return Object.entries(properties).map(([name, propSchema]) => ({
    name,
    in: location,
    required: location === 'path' ? true : required.has(name),
    ...(typeof propSchema.description === 'string' ? { description: propSchema.description } : {}),
    schema: propSchema,
  }));
}

function accessDescription(spec: RouteSpec): string {
  switch (spec.access.type) {
    case 'public':
      return '**Access:** public (no authentication).';
    case 'authenticated':
      return '**Access:** any signed-in user.';
    case 'permission':
      return `**Access:** requires permission \`${spec.access.permission}\` — roles: ${rolesWithPermission(
        spec.access.permission,
      )
        .map((role) => `\`${role}\``)
        .join(', ')}. Records outside the caller’s scope return \`404\`.`;
  }
}

function responseObject(spec: ResponseSpec, defs: Record<string, Json>): Json {
  if (!spec.schema) {
    return {
      description: spec.description,
      ...(spec.example === undefined
        ? {}
        : {
            content: { 'application/json': { schema: { type: 'object' }, example: spec.example } },
          }),
    };
  }
  const envelope = spec.paged ? pagedEnvelope(spec.schema) : successEnvelope(spec.schema);
  return {
    description: spec.description,
    content: {
      'application/json': {
        schema: jsonSchema(envelope, 'output', defs),
        ...(spec.example === undefined ? {} : { example: spec.example }),
      },
    },
  };
}

const errorExample = (code: string, message: string, details?: unknown) => ({
  success: false,
  error: {
    code,
    message,
    ...(details === undefined ? {} : { details }),
    requestId: '3f1c6a52-0f6e-4a3a-9d7e-3b6f3d1f6a11',
  },
});

function standardResponses(defs: Record<string, Json>): Record<string, Json> {
  const schema = jsonSchema(errorEnvelopeSchema, 'output', defs);
  const make = (description: string, example: unknown): Json => ({
    description,
    content: { 'application/json': { schema, example } },
  });
  return {
    BadRequest: make(
      'Validation failed. `details` lists each offending field.',
      errorExample('VALIDATION_FAILED', 'Request validation failed', [
        {
          location: 'body',
          path: 'password',
          message: 'Too small: expected string to have >=8 characters',
          code: 'too_small',
        },
      ]),
    ),
    Unauthorized: make(
      'Missing, invalid or expired access token, or the session was revoked. Codes: `AUTH_REQUIRED`, `AUTH_TOKEN_INVALID`, `AUTH_TOKEN_EXPIRED` (refresh and retry), `AUTH_SESSION_REVOKED` (sign in again).',
      errorExample('AUTH_TOKEN_EXPIRED', 'Access token expired'),
    ),
    Forbidden: make(
      'Authenticated, but the role may not do this (`FORBIDDEN`), or a forced password change is pending (`PASSWORD_CHANGE_REQUIRED`).',
      errorExample('FORBIDDEN', 'You do not have permission to perform this action'),
    ),
    TooManyRequests: make(
      'Rate limit exceeded; retry after the interval in the `RateLimit-*` headers.',
      errorExample('RATE_LIMITED', 'Too many requests, please try again later'),
    ),
    InternalError: make(
      'Unexpected server error. Quote the `requestId` when reporting it.',
      errorExample('INTERNAL_ERROR', 'An unexpected error occurred'),
    ),
  };
}

function operationFor(spec: RouteSpec, defs: Record<string, Json>): Json {
  const parameters: Json[] = [
    ...parametersFrom(spec.request?.params, 'path', defs),
    ...parametersFrom(spec.request?.query, 'query', defs),
    ...(spec.request?.headers ?? []).map((header) => ({
      name: header.name,
      in: 'header',
      required: header.required ?? false,
      description: header.description,
      schema: { type: 'string', ...(header.example ? { example: header.example } : {}) },
    })),
  ];

  const responses: Record<string, Json> = {};
  for (const [status, response] of Object.entries(spec.responses)) {
    responses[status] = responseObject(response, defs);
  }
  const addRef = (status: number, name: string) => {
    if (!(String(status) in responses))
      responses[String(status)] = { $ref: `#/components/responses/${name}` };
  };
  if (spec.request?.params || spec.request?.query || spec.request?.body) addRef(400, 'BadRequest');
  if (spec.access.type !== 'public') addRef(401, 'Unauthorized');
  if (
    spec.access.type === 'permission' ||
    (spec.access.type === 'authenticated' && !spec.access.allowPasswordChangePending)
  ) {
    addRef(403, 'Forbidden');
  }
  addRef(429, 'TooManyRequests');
  addRef(500, 'InternalError');

  return {
    operationId: spec.operationId,
    summary: spec.summary,
    description: [spec.description, accessDescription(spec)].filter(Boolean).join('\n\n'),
    tags: spec.tags,
    security: spec.access.type === 'public' ? [] : [{ bearerAuth: [] }],
    ...(parameters.length > 0 ? { parameters } : {}),
    ...(spec.request?.body
      ? {
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: jsonSchema(spec.request.body, 'input', defs),
                ...(spec.request.bodyExamples ? { examples: spec.request.bodyExamples } : {}),
              },
            },
          },
        }
      : {}),
    responses,
  };
}

export const API_VERSION = '0.2.0';

export function buildOpenApiDocument(registry: RouteRegistry): Json {
  const defs: Record<string, Json> = {};
  const paths: Record<string, Json> = {};
  const tagOrder: string[] = [];

  for (const spec of registry.routes) {
    const path = toOpenApiPath(spec.path);
    paths[path] ??= {};
    paths[path][spec.method] = operationFor(spec, defs);
    for (const tag of spec.tags) if (!tagOrder.includes(tag)) tagOrder.push(tag);
  }

  const responses = standardResponses(defs);

  // Zod emits `#/$defs/<name>` references; the OpenAPI home for them is components.schemas.
  const document: Json = {
    openapi: '3.1.0',
    info: {
      title: 'SafeAlert API',
      version: API_VERSION,
      description: [
        'Emergency reporting and response platform for Nepal.',
        '',
        '**Authentication.** Sign in via `/auth/login` (citizens) or `/auth/staff/login` (government and police staff) and send `Authorization: Bearer <accessToken>`. Access tokens last 15 minutes; renew them with `/auth/refresh` (refresh tokens rotate on every use — always store the newest one).',
        '',
        '**Envelope.** Successful responses are `{ "success": true, "data": …, "meta"?: … }`. Errors are `{ "success": false, "error": { "code", "message", "details"?, "requestId" } }`; switch on `code`, never on `message`.',
        '',
        '**Pagination.** List endpoints use cursors: pass `meta.nextCursor` as `cursor`. A cursor is valid only for the same `sortBy`/`order`/filters it came from.',
        '',
        '**Privacy.** Citizens are shown to staff by pseudonym only. Contact details can be revealed only through the explicit, audited `reveal-reporter` actions.',
        '',
        '**Geography.** A report’s coordinates are the *reported incident point only*; they are never an affected area. Danger zones are polygons approved by officials.',
      ].join('\n'),
    },
    servers: [{ url: '/api/v1', description: 'This server' }],
    tags: tagOrder.map((name) => ({ name, description: TAG_DESCRIPTIONS[name] ?? '' })),
    paths,
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      },
      schemas: defs,
      responses,
    },
  };

  return JSON.parse(
    JSON.stringify(document).replaceAll('#/$defs/', '#/components/schemas/'),
  ) as Json;
}
