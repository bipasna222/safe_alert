import { parseArgs } from 'node:util';
import { loadConfig } from '../config/env.js';
import { createAppContext } from '../context.js';
import { connectDatabase, disconnectDatabase } from '../db/connection.js';
import '../models/index.js';
import { createRootAdmin } from '../modules/auth/rootAdmin.service.js';
import { createLogger } from '../utils/logger.js';

/**
 * Operator CLI: create the first government administrator.
 *
 *   npm run admin:create-root --workspace @safealert/backend -- \
 *     --email admin@gov.example.np --name "Full Name" \
 *     --authority "Authority name" --designation "Title"
 *
 * Prints a one-time temporary password to the terminal (never to a log file). The account
 * must change it at first sign-in.
 */
const { values } = parseArgs({
  options: {
    email: { type: 'string' },
    name: { type: 'string' },
    authority: { type: 'string' },
    designation: { type: 'string' },
    force: { type: 'boolean', default: false },
  },
});

if (!values.email || !values.name || !values.authority || !values.designation) {
  process.stderr.write(
    'Usage: --email <email> --name <full name> --authority <authority name> --designation <title> [--force]\n',
  );
  process.exit(2);
}

const config = loadConfig();
const logger = createLogger({ ...config, logLevel: 'warn' });
let exitCode = 0;
try {
  await connectDatabase({ ...config, mongo: { ...config.mongo, autoIndex: true } }, logger);
  const ctx = createAppContext(config, logger);
  const result = await createRootAdmin(ctx, {
    email: values.email,
    displayName: values.name,
    authorityName: values.authority,
    designation: values.designation,
    force: values.force,
  });
  process.stdout.write(
    [
      '',
      `Root administrator created: ${values.email} (id ${result.id})`,
      `Temporary password (shown once, change it at first sign-in):`,
      `  ${result.temporaryPassword}`,
      '',
    ].join('\n'),
  );
} catch (error) {
  process.stderr.write(`Failed: ${error instanceof Error ? error.message : String(error)}\n`);
  exitCode = 1;
} finally {
  await disconnectDatabase();
}
process.exit(exitCode);
