import { createServer } from 'node:http';
import { createApplication } from './app.js';
import { ConfigError, loadConfig } from './config/env.js';
import { connectDatabase, disconnectDatabase, pingDatabase } from './db/connection.js';
import { startScheduler } from './jobs/scheduler.js';
import './models/index.js'; // register every model before the first request
import { createAlertsService } from './modules/alerts/alerts.service.js';
import { createSocketServer } from './modules/realtime/socket.gateway.js';
import { createLogger } from './utils/logger.js';

/**
 * Process entrypoint: validate config → connect DB → listen (HTTP + Socket.IO) → start
 * background jobs (push delivery, alert expiry) → shut down gracefully.
 */
async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      process.stderr.write(`${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }

  const logger = createLogger(config);
  await connectDatabase(config, logger);

  const { app, ctx } = createApplication({ config, logger, checkDatabase: pingDatabase });
  const server = createServer(app);
  const io = createSocketServer(server, ctx);
  const stopJobs = startScheduler(ctx, createAlertsService(ctx));
  server.listen(config.port, () => {
    logger.info(
      { port: config.port, env: config.env, push: config.push.provider },
      'SafeAlert API listening (REST + Socket.IO)',
    );
  });

  let shuttingDown = false;
  const shutdown = (signal: string, exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down');
    // Force exit if connections do not drain in time.
    const timer = setTimeout(() => process.exit(1), 10_000);
    timer.unref();
    // Let a running push batch finish recording its results before the database closes.
    void stopJobs().finally(() => {
      // Closes every socket and then the HTTP server.
      void io.close(() => {
        disconnectDatabase()
          .catch((err: unknown) => logger.error({ err }, 'error while closing MongoDB'))
          .finally(() => process.exit(exitCode));
      });
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    logger.fatal({ err: reason }, 'unhandled promise rejection');
    shutdown('unhandledRejection', 1);
  });
  process.on('uncaughtException', (err) => {
    logger.fatal({ err }, 'uncaught exception');
    shutdown('uncaughtException', 1);
  });
}

main().catch((error: unknown) => {
  process.stderr.write(
    `Failed to start: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
});
