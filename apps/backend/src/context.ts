import type { Logger } from 'pino';
import type { AppConfig } from './config/env.js';
import { createOtpSender, type OtpSender } from './modules/auth/otp.sender.js';
import { createPasswordService, type PasswordService } from './modules/auth/password.service.js';
import { createTokenService, type TokenService } from './modules/auth/token.service.js';
import { createFcmSender } from './modules/push/fcm.sender.js';
import { createPushDispatcher, type PushDispatcher } from './modules/push/push.dispatcher.js';
import type { PushSender } from './modules/push/push.sender.js';
import { createRealtimeHub, type RealtimeHub } from './modules/realtime/realtime.hub.js';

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
  /** Socket.IO events; a no-op until the server attaches Socket.IO. */
  realtime: RealtimeHub;
  push: {
    /** False when PUSH_PROVIDER=disabled: alerts stay in-app and no push rows are created. */
    enabled: boolean;
    dispatcher: PushDispatcher | null;
    /** Starts sending queued pushes now (in the background) instead of at the next scheduler tick. */
    kick(): void;
  };
}

export interface ContextOverrides {
  otpSender?: OtpSender;
  now?: () => Date;
  /** Replaces FCM (tests use a fake; there are no real FCM calls in tests). */
  pushSender?: PushSender;
  realtime?: RealtimeHub;
  /** Whether `push.kick()` sends immediately. Tests turn it off and drain explicitly. */
  autoDispatch?: boolean;
}

export function createAppContext(
  config: AppConfig,
  logger: Logger,
  overrides: ContextOverrides = {},
): AppContext {
  const now = overrides.now ?? (() => new Date());
  const realtime = overrides.realtime ?? createRealtimeHub();
  const sender =
    overrides.pushSender ??
    (config.push.provider === 'fcm' ? createFcmSender(config.push, logger) : null);
  const dispatcher = sender
    ? createPushDispatcher({
        sender,
        realtime,
        logger,
        now,
        maxAttempts: config.push.maxAttempts,
        iosCriticalAlertsEntitled: config.push.iosCriticalAlertsEntitled,
      })
    : null;
  const autoDispatch = overrides.autoDispatch ?? true;
  return {
    config,
    logger,
    passwords: createPasswordService(config.auth.bcryptCost),
    tokens: createTokenService(config.auth),
    otpSender: overrides.otpSender ?? createOtpSender(config.auth.otpDelivery, logger),
    now,
    realtime,
    push: {
      enabled: dispatcher !== null,
      dispatcher,
      kick() {
        if (!dispatcher || !autoDispatch) return;
        dispatcher.drain().catch((err: unknown) => logger.error({ err }, 'push dispatch failed'));
      },
    },
  };
}
