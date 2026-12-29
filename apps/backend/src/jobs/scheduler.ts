import type { AppContext } from '../context.js';
import type { AlertsService } from '../modules/alerts/alerts.service.js';

export const PUSH_TICK_MS = 2_000;
export const SWEEP_TICK_MS = 30_000;

/**
 * In-process background work for a single API instance:
 *  - every 2 s: send due pushes (new ones are also sent immediately via `ctx.push.kick()`;
 *    this tick picks up retries whose backoff has passed and rows a crashed run left behind);
 *  - every 30 s: re-run fan-outs that died half-way, and process alert expiry.
 *
 * All state lives in MongoDB, so a restart loses nothing, and several instances can run this
 * side by side (pushes and expiries are claimed atomically). A dedicated worker process or a
 * Redis queue (docs/ROADMAP_AND_RISKS.md D1) can replace this without changing the services.
 * Each job skips a tick while its previous run is still going.
 */
export function startScheduler(ctx: AppContext, alerts: AlertsService): () => Promise<void> {
  const inFlight = new Set<Promise<unknown>>();
  const every = (ms: number, name: string, job: () => Promise<unknown>) => {
    let busy = false;
    const timer = setInterval(() => {
      if (busy) return;
      busy = true;
      const run = job()
        .catch((err: unknown) => ctx.logger.error({ err, job: name }, 'background job failed'))
        .finally(() => {
          busy = false;
          inFlight.delete(run);
        });
      inFlight.add(run);
    }, ms);
    timer.unref();
    return timer;
  };

  const timers = [
    ...(ctx.push.dispatcher
      ? [every(PUSH_TICK_MS, 'push', () => ctx.push.dispatcher!.drain())]
      : []),
    every(SWEEP_TICK_MS, 'alerts-sweep', async () => {
      const result = await alerts.sweep();
      if (result.expired || result.fanoutsRetried) ctx.logger.info(result, 'alert sweep');
    }),
  ];

  return async () => {
    for (const timer of timers) clearInterval(timer);
    await Promise.allSettled([...inFlight]);
  };
}
