import { z } from 'zod';

/**
 * Environment configuration.
 *
 * All configuration comes from environment variables and is validated once at startup
 * (fail fast). Nothing in this file contains a secret or a default credential.
 */

const csv = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);

export interface ServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

/** Accepts the raw JSON key file or its base64 encoding (easier to store in some secret stores). */
export function parseServiceAccount(value: string): ServiceAccount | null {
  const trimmed = value.trim();
  const text = trimmed.startsWith('{') ? trimmed : Buffer.from(trimmed, 'base64').toString('utf8');
  try {
    const json = JSON.parse(text) as Record<string, unknown>;
    const { project_id: projectId, client_email: clientEmail, private_key: privateKey } = json;
    if (
      typeof projectId !== 'string' ||
      typeof clientEmail !== 'string' ||
      typeof privateKey !== 'string' ||
      !projectId ||
      !clientEmail ||
      !privateKey
    )
      return null;
    return { projectId, clientEmail, privateKey };
  } catch {
    return null;
  }
}

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    /** Full MongoDB connection string. Required: there is deliberately no default. */
    MONGODB_URI: z
      .string()
      .min(1, 'MONGODB_URI is required')
      .refine(
        (uri) => /^mongodb(\+srv)?:\/\//.test(uri),
        'MONGODB_URI must start with mongodb:// or mongodb+srv://',
      ),
    /**
     * Whether Mongoose builds indexes automatically on startup. Convenient in development and
     * tests; in production prefer `npm run db:sync-indexes` during deploys so a large index
     * build never happens implicitly on boot.
     */
    MONGODB_AUTO_INDEX: z
      .enum(['true', 'false'])
      .optional()
      .transform((value) => (value === undefined ? undefined : value === 'true')),

    /** Comma separated list of browser origins allowed by CORS (dashboards). */
    CORS_ORIGINS: z.string().optional(),
    /** Express `trust proxy` setting: number of proxy hops, or "false". */
    TRUST_PROXY: z
      .string()
      .default('false')
      .transform((value) => (value === 'false' ? false : Number.parseInt(value, 10)))
      .refine((value) => value === false || (Number.isInteger(value) && value >= 0), {
        message: 'TRUST_PROXY must be "false" or a non-negative integer (number of proxy hops)',
      }),
    BODY_LIMIT: z
      .string()
      .regex(/^\d+(kb|mb)$/i, 'BODY_LIMIT like "100kb"')
      .default('100kb'),

    RATE_LIMIT_WINDOW_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .default(15 * 60 * 1000),
    RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(300),
    /** Stricter per-IP limit shared by login, registration and password-reset endpoints. */
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(10),
    /** Per-user limit on creating reports / SOS (spam control; SOS has its own, higher cap). */
    REPORT_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(20),

    /**
     * HMAC secret for access tokens and reset codes. Required, no default, and long enough
     * to resist brute force. Generate with `openssl rand -base64 48`.
     */
    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    REFRESH_TTL_CITIZEN_SECONDS: z.coerce
      .number()
      .int()
      .min(3600)
      .default(30 * 24 * 3600),
    REFRESH_TTL_STAFF_SECONDS: z.coerce
      .number()
      .int()
      .min(900)
      .default(12 * 3600),
    /** bcrypt work factor. Production must use at least 12; tests may lower it for speed. */
    BCRYPT_COST: z.coerce.number().int().min(4).max(15).default(12),

    /**
     * How password-reset codes are delivered. `log` writes the code to the server log and is
     * for local development only. `disabled` sends nothing until an SMS/e-mail provider is
     * wired in (decision D2), so password reset is unavailable in that mode.
     */
    OTP_DELIVERY: z.enum(['log', 'disabled']).optional(),
    /**
     * Push delivery. `fcm` sends through Firebase Cloud Messaging; `disabled` keeps alerts
     * in-app only (inbox, active-alerts API and Socket.IO still work). Production must choose
     * explicitly, so a missing variable never silently turns push off.
     */
    PUSH_PROVIDER: z.enum(['fcm', 'disabled']).optional(),
    /**
     * Firebase service-account key: the JSON itself or its base64 encoding. When unset with
     * PUSH_PROVIDER=fcm, Google Application Default Credentials are used
     * (GOOGLE_APPLICATION_CREDENTIALS or the hosting platform's identity).
     */
    FIREBASE_SERVICE_ACCOUNT_JSON: z.string().optional(),
    /**
     * Set to true ONLY once Apple has granted the Critical Alerts entitlement to the iOS app
     * and the shipped build carries it. Until then iOS alerts use Time Sensitive delivery,
     * which does not sound in silent mode.
     */
    IOS_CRITICAL_ALERTS_ENTITLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    /** Attempts per push before it is given up (transient FCM errors are retried with backoff). */
    PUSH_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),

    /** Serve Swagger UI at /api/docs and the spec at /api/v1/openapi.json. */
    DOCS_ENABLED: z
      .enum(['true', 'false'])
      .optional()
      .transform((value) => (value === undefined ? undefined : value === 'true')),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && env.BCRYPT_COST < 12) {
      ctx.addIssue({
        code: 'custom',
        path: ['BCRYPT_COST'],
        message: 'BCRYPT_COST must be at least 12 in production',
      });
    }
    if (env.NODE_ENV === 'production' && env.OTP_DELIVERY === 'log') {
      ctx.addIssue({
        code: 'custom',
        path: ['OTP_DELIVERY'],
        message: 'OTP_DELIVERY=log would write reset codes to the logs; not allowed in production',
      });
    }
    if (env.NODE_ENV === 'production' && env.PUSH_PROVIDER === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['PUSH_PROVIDER'],
        message: 'PUSH_PROVIDER must be set in production ("fcm", or "disabled" deliberately)',
      });
    }
    if (env.FIREBASE_SERVICE_ACCOUNT_JSON !== undefined) {
      if (parseServiceAccount(env.FIREBASE_SERVICE_ACCOUNT_JSON) === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['FIREBASE_SERVICE_ACCOUNT_JSON'],
          message:
            'FIREBASE_SERVICE_ACCOUNT_JSON must be a service-account JSON (or its base64) with project_id, client_email and private_key',
        });
      }
    }
    if (env.NODE_ENV === 'production' && csv(env.CORS_ORIGINS).length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['CORS_ORIGINS'],
        message: 'CORS_ORIGINS must list the allowed dashboard origins in production',
      });
    }
  });

export interface AppConfig {
  env: 'development' | 'test' | 'production';
  isProduction: boolean;
  port: number;
  logLevel: string;
  mongo: { uri: string; autoIndex: boolean };
  http: {
    corsOrigins: string[];
    trustProxy: number | false;
    bodyLimit: string;
    rateLimit: { windowMs: number; max: number; authMax: number; reportMax: number };
  };
  auth: {
    jwtSecret: string;
    accessTtlSeconds: number;
    refreshTtlCitizenSeconds: number;
    refreshTtlStaffSeconds: number;
    bcryptCost: number;
    otpDelivery: 'log' | 'disabled';
  };
  push: {
    provider: 'fcm' | 'disabled';
    /** Parsed service account; undefined → Application Default Credentials. */
    serviceAccount?: ServiceAccount;
    iosCriticalAlertsEntitled: boolean;
    maxAttempts: number;
  };
  docsEnabled: boolean;
}

export class ConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid environment configuration:\n - ${issues.join('\n - ')}`);
    this.name = 'ConfigError';
  }
}

/** Parse and validate the given environment. Throws {@link ConfigError} with every problem. */
export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    throw new ConfigError(
      parsed.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
    );
  }
  const env = parsed.data;
  return {
    env: env.NODE_ENV,
    isProduction: env.NODE_ENV === 'production',
    port: env.PORT,
    logLevel: env.LOG_LEVEL,
    mongo: {
      uri: env.MONGODB_URI,
      autoIndex: env.MONGODB_AUTO_INDEX ?? env.NODE_ENV !== 'production',
    },
    http: {
      corsOrigins: csv(env.CORS_ORIGINS),
      trustProxy: env.TRUST_PROXY,
      bodyLimit: env.BODY_LIMIT,
      rateLimit: {
        windowMs: env.RATE_LIMIT_WINDOW_MS,
        max: env.RATE_LIMIT_MAX,
        authMax: env.AUTH_RATE_LIMIT_MAX,
        reportMax: env.REPORT_RATE_LIMIT_MAX,
      },
    },
    auth: {
      jwtSecret: env.JWT_ACCESS_SECRET,
      accessTtlSeconds: env.JWT_ACCESS_TTL_SECONDS,
      refreshTtlCitizenSeconds: env.REFRESH_TTL_CITIZEN_SECONDS,
      refreshTtlStaffSeconds: env.REFRESH_TTL_STAFF_SECONDS,
      bcryptCost: env.BCRYPT_COST,
      otpDelivery: env.OTP_DELIVERY ?? (env.NODE_ENV === 'production' ? 'disabled' : 'log'),
    },
    push: {
      provider: env.PUSH_PROVIDER ?? 'disabled',
      ...(env.FIREBASE_SERVICE_ACCOUNT_JSON
        ? {
            serviceAccount: parseServiceAccount(
              env.FIREBASE_SERVICE_ACCOUNT_JSON,
            ) as ServiceAccount,
          }
        : {}),
      iosCriticalAlertsEntitled: env.IOS_CRITICAL_ALERTS_ENTITLED,
      maxAttempts: env.PUSH_MAX_ATTEMPTS,
    },
    docsEnabled: env.DOCS_ENABLED ?? env.NODE_ENV !== 'production',
  };
}
