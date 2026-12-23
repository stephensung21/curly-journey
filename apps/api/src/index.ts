import { runAlerts } from './alerts/runAlerts';
import { runDaily } from './daily/runDaily';
import { createApp, type Deps } from './app';
import { coinSpotClient } from './coinspot/client';
import { neonDb } from './db/db';
import { pocketSmithClient } from './pocketsmith/client';
import { PriceError, yahooPrices } from './prices/yahoo';
import { expoPush, PushError } from './push/expo';
import { runSync, syncDue } from './sync/runSync';

type Env = {
  DATABASE_URL: string;
  POCKETSMITH_KEY: string;
  COINSPOT_KEY?: string;
  COINSPOT_SECRET?: string;
  EXPO_ACCESS_TOKEN?: string;
};

/** Every 4 hours, 2 minutes after sync so it shares the same Neon compute wakeup. Must match wrangler.toml. */
const ALERTS_CRON = '2 */4 * * *';
/** Daily at 08:04 UTC (evening in Sydney), sharing the 08:00 sync/alerts Neon wakeup. Must match wrangler.toml. */
const DAILY_CRON = '4 8 * * *';

function depsFor(env: Env): Deps {
  return {
    db: neonDb(env.DATABASE_URL),
    pocketsmith: pocketSmithClient(env.POCKETSMITH_KEY),
    now: () => new Date(),
    coinspot: env.COINSPOT_KEY && env.COINSPOT_SECRET ? coinSpotClient(env.COINSPOT_KEY, env.COINSPOT_SECRET) : undefined,
    push: expoPush(env.EXPO_ACCESS_TOKEN),
    prices: yahooPrices(),
  };
}

export default {
  fetch(request: Request, env: Env): Response | Promise<Response> {
    return createApp(depsFor(env)).fetch(request);
  },
  scheduled(event: { cron?: string }, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }): void {
    const deps = depsFor(env);
    if (event.cron === ALERTS_CRON) {
      ctx.waitUntil(
        runAlerts(deps).catch((e: unknown) => {
          // Status only: the error text could echo connection details.
          console.error('alerts failed', e instanceof PushError ? e.status : 'error');
        }),
      );
      return;
    }
    if (event.cron === DAILY_CRON) {
      ctx.waitUntil(
        runDaily(deps).catch((e: unknown) => {
          // Status only: the error text could echo connection details.
          console.error('daily failed', e instanceof PriceError ? e.status : 'error');
        }),
      );
      return;
    }
    ctx.waitUntil(
      (async () => {
        // Sync runs every 4 hours; syncDue still skips if a manual sync ran recently.
        if (!(await syncDue(deps.db, deps.now()))) return;
        const result = await runSync(deps);
        // Status only: the error text could echo connection details.
        if (result.status === 'failed') console.error('sync failed', result.status);
      })(),
    );
  },
};
