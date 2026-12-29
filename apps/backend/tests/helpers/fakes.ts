import type { TokenMessage } from 'firebase-admin/messaging';
import type { PushOutcome, PushSender } from '../../src/modules/push/push.sender.js';
import type {
  RealtimeHub,
  ServerEvents,
  Namespace,
} from '../../src/modules/realtime/realtime.hub.js';

/**
 * Stands in for FCM. Records every message; by default each one succeeds. `failNext` scripts
 * outcomes for upcoming messages by token (consumed in order), e.g. a transient error twice.
 */
export class FakePushSender implements PushSender {
  readonly name = 'fake';
  readonly sent: TokenMessage[] = [];
  private scripted = new Map<string, Extract<PushOutcome, { ok: false }>[]>();
  private counter = 0;

  failNext(token: string, ...outcomes: Extract<PushOutcome, { ok: false }>[]): void {
    this.scripted.set(token, [...(this.scripted.get(token) ?? []), ...outcomes]);
  }

  sendBatch(messages: TokenMessage[]): Promise<PushOutcome[]> {
    return Promise.resolve(
      messages.map((message) => {
        const queue = this.scripted.get(message.token);
        const failure = queue?.shift();
        if (failure) return failure;
        this.sent.push(message);
        this.counter += 1;
        return { ok: true as const, messageId: `projects/test/messages/${this.counter}` };
      }),
    );
  }

  to(token: string): TokenMessage[] {
    return this.sent.filter((m) => m.token === token);
  }

  reset(): void {
    this.sent.length = 0;
    this.scripted.clear();
  }
}

export const transient = (code = 'messaging/server-unavailable') => ({
  ok: false as const,
  code,
  message: 'try later',
  retryable: true,
  tokenInvalid: false,
});
export const tokenGone = () => ({
  ok: false as const,
  code: 'messaging/registration-token-not-registered',
  message: 'Requested entity was not found.',
  retryable: false,
  tokenInvalid: true,
});

export interface RecordedEvent {
  namespace: Namespace;
  rooms: string[];
  event: keyof ServerEvents;
  payload: unknown;
}

/** Records realtime emits instead of sending them. */
export class RecordingHub implements RealtimeHub {
  readonly events: RecordedEvent[] = [];
  emit<E extends keyof ServerEvents>(
    namespace: Namespace,
    room: string | string[],
    event: E,
    payload: ServerEvents[E],
  ): void {
    this.events.push({ namespace, rooms: Array.isArray(room) ? room : [room], event, payload });
  }
  attach(): void {}
  of(event: keyof ServerEvents): RecordedEvent[] {
    return this.events.filter((e) => e.event === event);
  }
  reset(): void {
    this.events.length = 0;
  }
}

/** A clock tests can move forward. */
export function testClock(start = new Date()) {
  let current = start.getTime();
  return {
    now: () => new Date(current),
    advance(ms: number) {
      current += ms;
    },
    set(date: Date) {
      current = date.getTime();
    },
  };
}
