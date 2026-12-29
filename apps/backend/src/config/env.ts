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
  })
  .superRefine((env, ctx) => {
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
    rateLimit: { windowMs: number; max: number };
  };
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
      rateLimit: { windowMs: env.RATE_LIMIT_WINDOW_MS, max: env.RATE_LIMIT_MAX },
    },
  };
}
