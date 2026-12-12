import { createAppRequests } from "../../packages/integrations/src/server/appRequests.js";
import { moduleClock } from "./moduleClock.mjs";

// A connected account's key as integrations hands it to bots and connectors (D-96): the token, and the account's own
// fetch, made by the real pacer (appRequests.js) over turns kept in memory as plugin_account_turns keeps them. Its
// requests reach `globalThis.fetch`, a test's stand-in for the app, when they're sent; `sent` counts them, so a test sees
// every request went through the pacer. The app allows plenty by default, so a test's requests seldom wait their turn;
// a test whose requests do wait (a busy app's short wait, waited out once) gives a `clock` (pacerClock), on which each
// wait passes at its full length, never in real time.

/**
 * The pacer's own clock for a test (moduleClock on appRequests.js): its waits for a turn are held, and its Date.now reads
 * the moved clock. Make it before the keys that use it.
 * @param {{ mock: object }} context the test's
 */
export const pacerClock = (context) => moduleClock(context, "integrations/src/server/appRequests.js", { dates: true });

// The wait each clock is passing now: requests sent together pass each wait once, one at a time.
const passingNow = new WeakMap();

/**
 * Settles `work` (a request through the pacer), passing each wait of its turn on `clock` at its full length as the
 * pacer begins it. Requests sent together share the clock's waits.
 * @param {ReturnType<typeof pacerClock>} clock
 * @param {Promise<any>} work
 */
export async function withWaitsPassed(clock, work) {
  let done = false;
  const settled = Promise.resolve(work).finally(() => {
    done = true;
  });
  settled.catch(() => {});
  const waiting = () => [...clock.pending].filter((timer) => !timer.every);
  const passNext = async () => {
    const [next] = waiting().sort((a, b) => a.at - b.at);
    if (next) await clock.advance(next.at - clock.now());
  };
  while (!done) {
    if (!passingNow.has(clock) && waiting().length) {
      passingNow.set(clock, passNext().finally(() => passingNow.delete(clock)));
    }
    await (passingNow.get(clock) ?? new Promise((resolve) => setImmediate(resolve)));
  }
  return settled;
}

/** An account's turns in memory: lockOrCreate runs one work at a time per account, as the row's lock does. */
export function memoryTurns() {
  const rows = new Map();
  const queues = new Map();
  return {
    rows,
    lockOrCreate(row, _options, work) {
      const id = String(row.id);
      const run = (queues.get(id) || Promise.resolve()).then(() => {
        if (!rows.has(id)) rows.set(id, { ...row });
        return work({ ...rows.get(id) }, {});
      });
      queues.set(id, run.catch(() => {}));
      return run;
    },
    async patch(id, changes) {
      rows.set(String(id), { ...rows.get(String(id)), ...changes });
    }
  };
}

/**
 * @param {string} token
 * @param {{ app?: string, limits?: { requests: number, seconds: number }, pace?: string | null, now?: () => number,
 *   clock?: ReturnType<typeof pacerClock> }} [options]
 * @returns {{ token: string, fetch: typeof fetch, sent: number, turns: ReturnType<typeof memoryTurns> }}
 */
export function appKey(token, { app = "The app", limits = { requests: 6000, seconds: 60 }, pace = null, now, clock = null } = {}) {
  const turns = memoryTurns();
  const requests = createAppRequests({ turns, systemContext: () => ({}), ...(now ? { now } : {}) });
  const key = { token, sent: 0, turns, fetch: null };
  const paced = requests.fetchFor({ id: token, pace }, { name: app, limits }, (url, init) => {
    key.sent += 1;
    return globalThis.fetch(url, init);
  });
  key.fetch = clock ? (url, init) => withWaitsPassed(clock, paced(url, init)) : paced;
  return key;
}

/** What connections.accessToken gives for an account: its token and its own paced fetch, as appKey makes them. */
export function accessOf(token, options) {
  const key = appKey(token, options);
  return { accessToken: token, fetch: key.fetch, key };
}
