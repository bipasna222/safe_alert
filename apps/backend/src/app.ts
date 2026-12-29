import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import type { Logger } from 'pino';
import type { AppConfig } from './config/env.js';
import { createAppContext, type AppContext, type ContextOverrides } from './context.js';
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createGlobalRateLimiter } from './middleware/rateLimiter.js';
import { requestContext } from './middleware/requestContext.js';
import type { OtpSender } from './modules/auth/otp.sender.js';
import { buildOpenApiDocument } from './openapi/document.js';
import type { RouteRegistry } from './openapi/registry.js';
import { buildRegistry } from './routes/index.js';

export interface AppDependencies {
  config: AppConfig;
  logger: Logger;
  checkDatabase: () => Promise<boolean>;
  /** Replace the OTP delivery adapter (tests capture codes here). */
  otpSender?: OtpSender;
  now?: () => Date;
  /** Push/realtime substitutes for tests (see ContextOverrides). */
  pushSender?: ContextOverrides['pushSender'];
  realtime?: ContextOverrides['realtime'];
  autoDispatch?: boolean;
}

export interface Application {
  app: Express;
  ctx: AppContext;
  registry: RouteRegistry;
}

/**
 * Builds the Express application. Pure construction — no network listeners, no DB connection —
 * so tests can create isolated instances with their own configuration.
 */
export function createApplication(deps: AppDependencies): Application {
  const { config, logger } = deps;
  const ctx = createAppContext(config, logger, {
    ...(deps.otpSender ? { otpSender: deps.otpSender } : {}),
    ...(deps.now ? { now: deps.now } : {}),
    ...(deps.pushSender ? { pushSender: deps.pushSender } : {}),
    ...(deps.realtime ? { realtime: deps.realtime } : {}),
    ...(deps.autoDispatch !== undefined ? { autoDispatch: deps.autoDispatch } : {}),
  });
  const registry = buildRegistry(ctx, { checkDatabase: deps.checkDatabase });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.http.trustProxy);

  app.use(requestContext);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req as express.Request).id,
      // Request/response bodies are never logged; only method, url, status and timing.
      serializers: {
        req: (req: { id: string; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          url: req.url,
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
    }),
  );
  app.use(
    helmet({
      // `upgrade-insecure-requests` breaks plain-HTTP local development in some browsers.
      contentSecurityPolicy: config.isProduction
        ? undefined
        : { directives: { upgradeInsecureRequests: null } },
    }),
  );
  app.use(
    cors({
      // Mobile apps and server-to-server calls send no Origin header and are allowed; browsers
      // only get CORS headers for dashboard origins on the allow-list.
      origin: (origin, callback) =>
        callback(null, !origin || config.http.corsOrigins.includes(origin)),
      // Credentials (the dashboard's HttpOnly refresh cookie) are only ever honoured for the
      // allow-listed dashboard origins above — never for `*`.
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: config.http.bodyLimit }));

  // Global per-IP limit on every API path (including unknown ones) except the health probes,
  // which a load balancer must always be able to reach.
  const globalLimiter = createGlobalRateLimiter(config.http.rateLimit);
  const HEALTH_PATHS = new Set(['/health', '/health/ready']);
  app.use('/api/v1', (req, res, next) =>
    HEALTH_PATHS.has(req.path) ? next() : globalLimiter(req, res, next),
  );
  app.use('/api/v1', registry.mount(ctx));

  if (config.docsEnabled) {
    const document = buildOpenApiDocument(registry);
    app.get('/api/v1/openapi.json', (_req, res) => {
      res.json(document);
    });
    app.use(
      '/api/docs',
      swaggerUi.serve,
      swaggerUi.setup(document, {
        customSiteTitle: 'SafeAlert API',
        swaggerOptions: { persistAuthorization: true },
      }),
    );
  }

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  return { app, ctx, registry };
}

export function createApp(deps: AppDependencies): Express {
  return createApplication(deps).app;
}
