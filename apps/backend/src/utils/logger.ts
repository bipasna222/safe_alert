import { pino, type Logger } from 'pino';
import type { AppConfig } from '../config/env.js';

/**
 * Paths that must never reach log output. Request/response bodies are not logged at all;
 * this is defence in depth for anything that is logged by accident.
 */
export const REDACTED_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.password',
  '*.passwordHash',
  '*.token',
  '*.refreshToken',
  '*.fcmToken',
  '*.phone',
  '*.email',
  '*.location',
];

export function createLogger(config: Pick<AppConfig, 'env' | 'logLevel'>): Logger {
  return pino({
    level: config.env === 'test' ? 'silent' : config.logLevel,
    redact: { paths: REDACTED_PATHS, censor: '[REDACTED]' },
    ...(config.env === 'development'
      ? {
          transport: {
            target: 'pino-pretty',
            options: { colorize: true, translateTime: 'SYS:HH:MM:ss' },
          },
        }
      : {}),
  });
}
