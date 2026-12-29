import mongoose from 'mongoose';
import type { Logger } from 'pino';
import type { AppConfig } from '../config/env.js';

/**
 * MongoDB connection management.
 *
 * Mongoose-wide safety settings are applied once here:
 *  - sanitizeFilter: any `$operator` smuggled inside a user-supplied filter value is treated
 *    as a literal, which blocks NoSQL operator injection (`{ "phone": { "$ne": null } }`).
 *  - strictQuery: filters on fields that are not in the schema are dropped, not trusted.
 */
export function applyGlobalMongooseSettings(): void {
  mongoose.set('sanitizeFilter', true);
  mongoose.set('strictQuery', true);
}

export async function connectDatabase(config: AppConfig, logger: Logger): Promise<typeof mongoose> {
  applyGlobalMongooseSettings();

  mongoose.connection.on('disconnected', () => logger.warn('MongoDB disconnected'));
  mongoose.connection.on('reconnected', () => logger.info('MongoDB reconnected'));
  mongoose.connection.on('error', (err: unknown) =>
    logger.error({ err }, 'MongoDB connection error'),
  );

  await mongoose.connect(config.mongo.uri, {
    autoIndex: config.mongo.autoIndex,
    serverSelectionTimeoutMS: 5000,
    maxPoolSize: 20,
  });
  logger.info({ db: mongoose.connection.name }, 'MongoDB connected');
  return mongoose;
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
}

/** True when the driver has an open connection. */
export function isDatabaseConnected(): boolean {
  return mongoose.connection.readyState === mongoose.ConnectionStates.connected;
}

/** Round-trip ping used by the readiness probe; never throws. */
export async function pingDatabase(): Promise<boolean> {
  if (!isDatabaseConnected() || !mongoose.connection.db) return false;
  try {
    await mongoose.connection.db.admin().ping();
    return true;
  } catch {
    return false;
  }
}
