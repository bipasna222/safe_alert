import type { TokenMessage } from 'firebase-admin/messaging';

/**
 * The push provider seen by the rest of the system. FCM is the only real implementation;
 * tests substitute a fake (no real FCM calls in tests, docs/ARCHITECTURE.md §2).
 *
 * A sender never throws for a per-message problem: every message gets an outcome, in order,
 * so the dispatcher can record exactly what happened to each device.
 */
export type PushOutcome =
  | { ok: true; messageId: string }
  | {
      ok: false;
      code: string;
      message: string;
      /** Worth trying again later (provider overloaded, network, quota). */
      retryable: boolean;
      /** The registration token is dead: stop using it. */
      tokenInvalid: boolean;
    };

export interface PushSender {
  readonly name: string;
  /** At most {@link MAX_BATCH} messages; returns one outcome per message, same order. */
  sendBatch(messages: TokenMessage[]): Promise<PushOutcome[]>;
}

/** FCM's limit for one sendEach call. */
export const MAX_BATCH = 500;

/** Errors meaning the token will never work again (uninstalled app, other Firebase project). */
const TOKEN_GONE = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/mismatched-credential',
  'messaging/sender-id-mismatch',
]);

/** Errors that a later attempt may get past. */
const TRANSIENT = new Set([
  'messaging/server-unavailable',
  'messaging/internal-error',
  'messaging/unknown-error',
  'messaging/message-rate-exceeded',
  'messaging/device-message-rate-exceeded',
  'messaging/quota-exceeded',
  'app/network-error',
  'app/network-timeout',
  'messaging/network-error',
]);

/**
 * Maps a provider error to what the dispatcher should do. Unknown codes are treated as
 * transient: retrying a few times with backoff is safer for an emergency alert than giving up
 * on an error we have not seen before. `mismatched-credential` is a server misconfiguration
 * on FCM's side, but for the *device* it is final, so it is grouped with dead tokens only when
 * FCM reports it per message.
 */
export function classifyPushError(
  error: { code?: unknown; message?: unknown } | undefined,
): Extract<PushOutcome, { ok: false }> {
  const code = typeof error?.code === 'string' ? error.code : 'unknown';
  const message = (typeof error?.message === 'string' ? error.message : 'Push failed').slice(
    0,
    280,
  );
  if (TOKEN_GONE.has(code))
    return { ok: false, code, message, retryable: false, tokenInvalid: true };
  if (code === 'messaging/invalid-argument' || code === 'messaging/payload-size-limit-exceeded') {
    // Our message is wrong (or the token is malformed): retrying the same bytes cannot help.
    return { ok: false, code, message, retryable: false, tokenInvalid: false };
  }
  if (code === 'messaging/third-party-auth-error') {
    // APNs certificate/key problem on the Firebase project: an operator must fix it, but the
    // device is fine, so keep retrying within the attempt budget.
    return { ok: false, code, message, retryable: true, tokenInvalid: false };
  }
  return {
    ok: false,
    code,
    message,
    retryable: TRANSIENT.has(code) || code === 'unknown',
    tokenInvalid: false,
  };
}
