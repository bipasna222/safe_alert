import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import { afterAll, afterEach, beforeAll, inject } from 'vitest';
import { applyGlobalMongooseSettings } from '../../src/db/connection.js';
import { syncAllIndexes } from '../../src/models/index.js';

/**
 * Registers hooks that give the calling test file its own empty database with every index
 * built (unique/partial/2dsphere indexes must exist for the tests to mean anything).
 *
 * Collections are emptied through the native driver, which deliberately bypasses the
 * append-only guards on audit/timeline models.
 */
export function useTestDatabase(): void {
  beforeAll(async () => {
    applyGlobalMongooseSettings();
    const dbName = `safealert_test_${randomBytes(6).toString('hex')}`;
    await mongoose.connect(inject('mongoUri'), { dbName, autoIndex: false });
    await syncAllIndexes();
  });

  afterEach(async () => {
    const db = mongoose.connection.db;
    if (!db) return;
    const collections = await db.collections();
    await Promise.all(collections.map((collection) => collection.deleteMany({})));
  });

  afterAll(async () => {
    await mongoose.connection.db?.dropDatabase();
    await mongoose.disconnect();
  });
}
