import { applicationDefault, cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getMessaging, type TokenMessage } from 'firebase-admin/messaging';
import type { Logger } from 'pino';
import type { AppConfig } from '../../config/env.js';
import { classifyPushError, MAX_BATCH, type PushOutcome, type PushSender } from './push.sender.js';

const APP_NAME = 'safealert-push';

/**
 * Firebase Cloud Messaging through the Firebase Admin SDK (HTTP v1 API).
 *
 * Credentials: the service account from FIREBASE_SERVICE_ACCOUNT_JSON, or Application Default
 * Credentials. The key is never logged. A whole-batch failure (network down, credentials
 * rejected) marks every message in the batch as retryable rather than throwing, so the queue
 * keeps its state and tries again.
 */
export function createFcmSender(config: AppConfig['push'], logger: Logger): PushSender {
  const existing = getApps().find((app) => app.name === APP_NAME);
  const app: App =
    existing ??
    initializeApp(
      config.serviceAccount
        ? {
            credential: cert({
              projectId: config.serviceAccount.projectId,
              clientEmail: config.serviceAccount.clientEmail,
              // Keys pasted into env files often carry literal "\n" sequences.
              privateKey: config.serviceAccount.privateKey.replace(/\\n/g, '\n'),
            }),
            projectId: config.serviceAccount.projectId,
          }
        : { credential: applicationDefault() },
      APP_NAME,
    );
  const messaging = getMessaging(app);

  return {
    name: 'fcm',
    async sendBatch(messages: TokenMessage[]): Promise<PushOutcome[]> {
      if (messages.length === 0) return [];
      if (messages.length > MAX_BATCH) throw new Error(`at most ${MAX_BATCH} messages per batch`);
      try {
        const result = await messaging.sendEach(messages);
        return result.responses.map((response) =>
          response.success && response.messageId
            ? { ok: true as const, messageId: response.messageId }
            : classifyPushError(response.error),
        );
      } catch (error) {
        const failure = classifyPushError(error as { code?: unknown; message?: unknown });
        logger.warn({ code: failure.code, count: messages.length }, 'FCM batch failed; will retry');
        // Whatever the code, nothing in this batch was sent: retry all of it, keep the tokens.
        return messages.map(() => ({ ...failure, retryable: true, tokenInvalid: false }));
      }
    },
  };
}
