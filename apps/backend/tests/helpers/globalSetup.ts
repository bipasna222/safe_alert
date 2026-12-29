import { execFileSync } from 'node:child_process';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { TestProject } from 'vitest/node';

/**
 * Starts one throw-away MongoDB for the whole test run. Each test file then uses its own
 * database on it (see testDatabase.ts), so files can run in parallel without interfering.
 *
 * Binary selection: MONGOMS_SYSTEM_BINARY if set, otherwise a `mongod` on PATH, otherwise
 * mongodb-memory-server downloads one (needs network on first run).
 */
declare module 'vitest' {
  export interface ProvidedContext {
    mongoUri: string;
  }
}

function findSystemMongod(): string | undefined {
  if (process.env.MONGOMS_SYSTEM_BINARY) return process.env.MONGOMS_SYSTEM_BINARY;
  try {
    return execFileSync('which', ['mongod'], { encoding: 'utf8' }).trim() || undefined;
  } catch {
    return undefined;
  }
}

let server: MongoMemoryServer | undefined;

export async function setup(project: TestProject): Promise<void> {
  const systemBinary = findSystemMongod();
  server = await MongoMemoryServer.create(systemBinary ? { binary: { systemBinary } } : {});
  project.provide('mongoUri', server.getUri());
}

export async function teardown(): Promise<void> {
  await server?.stop();
}
