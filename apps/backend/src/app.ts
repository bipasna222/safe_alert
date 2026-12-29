import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';
import type { AppConfig } from './config/env.js';
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createGlobalRateLimiter } from './middleware/rateLimiter.js';
import { requestContext } from './middleware/requestContext.js';
import { createApiRouter } from './routes/index.js';

export interface AppDependencies {
  config: AppConfig;
  logger: Logger;
  checkDatabase: () => Promise<boolean>;
}

/**
 * Builds the Express application. Pure construction — no network listeners, no DB connection —
 * so tests can create isolated instances with their own configuration.
 */
export function createApp({ config, logger, checkDatabase }: AppDependencies): Express {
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
  app.use(helmet());
  app.use(
    cors({
      // Mobile apps and server-to-server calls send no Origin header and are allowed; browsers
      // only get CORS headers for dashboard origins on the allow-list.
      origin: (origin, callback) =>
        callback(null, !origin || config.http.corsOrigins.includes(origin)),
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: config.http.bodyLimit }));

  app.use(
    '/api/v1',
    createApiRouter({ checkDatabase, rateLimiter: createGlobalRateLimiter(config.http.rateLimit) }),
  );

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  return app;
}
