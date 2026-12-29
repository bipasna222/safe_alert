import type { Logger } from 'pino';
import type { AppConfig } from '../../config/env.js';

/**
 * Delivery of one-time codes (password reset). The SMS/e-mail provider is not chosen yet
 * (decision D2), so delivery is an adapter with two built-in modes:
 *
 *  - `log`      development only: prints the code to the server log so the flow can be tried
 *               locally. Config validation forbids this in production.
 *  - `disabled` sends nothing and says so in the log. Password reset cannot complete until a
 *               real adapter is configured.
 *
 * Adding a provider = implement `OtpSender` and select it in `createOtpSender`.
 */

export interface OtpMessage {
  purpose: 'password_reset';
  /** Where to send it. Exactly one is set, matching how the user identified themselves. */
  phone?: string;
  email?: string;
  code: string;
  expiresInMinutes: number;
}

export interface OtpSender {
  send(message: OtpMessage): Promise<void>;
}

export function createOtpSender(mode: AppConfig['auth']['otpDelivery'], logger: Logger): OtpSender {
  if (mode === 'log') {
    return {
      send(message) {
        logger.warn(
          { purpose: message.purpose, to: message.phone ?? message.email, code: message.code },
          'DEV ONLY: one-time code (OTP_DELIVERY=log)',
        );
        return Promise.resolve();
      },
    };
  }
  return {
    send(message) {
      logger.warn(
        { purpose: message.purpose },
        'one-time code NOT delivered: no OTP provider configured (OTP_DELIVERY=disabled)',
      );
      return Promise.resolve();
    },
  };
}
