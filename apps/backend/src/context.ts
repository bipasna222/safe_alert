import type { Logger } from 'pino';
import type { AppConfig } from './config/env.js';
import { createOtpSender, type OtpSender } from './modules/auth/otp.sender.js';
import { createPasswordService, type PasswordService } from './modules/auth/password.service.js';
import { createTokenService, type TokenService } from './modules/auth/token.service.js';

/**
 * Everything a service needs from the outside world, built once at startup (or per test).
 * Passing it explicitly (rather than importing singletons) keeps services testable and makes
 * each dependency visible.
 */
export interface AppContext {
  config: AppConfig;
  logger: Logger;
  passwords: PasswordService;
  tokens: TokenService;
  otpSender: OtpSender;
  /** Clock, overridable in tests. */
  now: () => Date;
}

export function createAppContext(
  config: AppConfig,
  logger: Logger,
  overrides: Partial<Pick<AppContext, 'otpSender' | 'now'>> = {},
): AppContext {
  return {
    config,
    logger,
    passwords: createPasswordService(config.auth.bcryptCost),
    tokens: createTokenService(config.auth),
    otpSender: overrides.otpSender ?? createOtpSender(config.auth.otpDelivery, logger),
    now: overrides.now ?? (() => new Date()),
  };
}
