import { AsyncLocalStorage } from "node:async_hooks";

// Who hears that the work in progress is waiting for a connected account's app (D-96): a bot's step, whose status line
// then says the app is holding it up, so the person knows it isn't stuck. The paced fetch every request to an app goes
// through (integrations' appRequests.js) says each wait; work nobody listens to says it to nobody. And what ends the
// work's requests: a bot's step ends with its turn (its tool call's abortSignal, which a Stop aborts, D-172), so a
// request still waiting its turn stops waiting and none is sent, whichever app's tool sent it.
const listening = new AsyncLocalStorage();
const ending = new AsyncLocalStorage();

/**
 * Runs `work` with `listener` hearing each wait for an app inside it.
 * @template T
 * @param {(app: string, why: "busy" | "pace", ms: number) => void} listener
 * @param {() => T} work
 * @returns {T}
 */
export const hearingAppWaits = (listener, work) => listening.run(listener, work);

/**
 * The work in progress is about to wait `ms` for `app`: `busy`, the app asked to wait; `pace`, the turn the account's
 * Request pace gives the request is still to come.
 * @param {string} app the app's name (Gmail)
 * @param {"busy" | "pace"} why
 * @param {number} ms
 */
export function appWaiting(app, why, ms) {
  listening.getStore()?.(app, why, ms);
}

/**
 * Runs `work` with `signal` ending each request to an app it sends, as fetch's own signal would (with any the request
 * gives itself): one waiting its turn rejects with the signal's reason, and none is sent once it aborted. Inside other
 * such work, either signal ends them. No signal leaves the work as it was. The signal ends only what the work sends
 * while it runs: a context it leaves behind (a timer or an emitter made in it) keeps the store after the work is over,
 * and a request sent from there later isn't the work's.
 * @template T
 * @param {AbortSignal | null | undefined} signal
 * @param {() => T | Promise<T>} work
 * @returns {Promise<T>}
 */
export async function endingAppRequests(signal, work) {
  if (!signal) return work();
  const outer = appRequestsEnd();
  const end = { signal: outer ? AbortSignal.any([outer, signal]) : signal, over: false };
  try {
    return await ending.run(end, work);
  } finally {
    end.over = true;
  }
}

/** What ends the requests to apps the work in progress sends (endingAppRequests), or undefined when nothing does. */
export function appRequestsEnd() {
  const end = ending.getStore();
  return end && !end.over ? end.signal : undefined;
}
