import mongoose from 'mongoose';
import { loadConfig } from '../config/env.js';
import { connectDatabase, disconnectDatabase } from '../db/connection.js';
import { syncAllIndexes } from '../models/index.js';
import { createLogger } from '../utils/logger.js';

/**
 * Deploy step: create/update every declared index (incl. 2dsphere and partial unique indexes)
 * and drop indexes no longer declared. Run with `npm run db:sync-indexes`.
 */
const config = loadConfig();
const logger = createLogger({ ...config, env: config.env === 'test' ? 'development' : config.env });

try {
  await connectDatabase({ ...config, mongo: { ...config.mongo, autoIndex: false } }, logger);
  await syncAllIndexes();
  logger.info({ models: mongoose.modelNames() }, 'indexes synchronised');
} catch (error) {
  logger.error({ err: error }, 'index synchronisation failed');
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
