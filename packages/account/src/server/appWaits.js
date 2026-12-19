import { AsyncLocalStorage } from "node:async_hooks";

// Who hears that the work in progress is waiting for a connected account's app (D-96): a bot's step, whose status line
// then says the app is holding it up, so the person knows it isn't stuck. The paced fetch every request to an app goes
// through (integrations' appRequests.js) says each wait; work nobody listens to says it to nobody.
const listening = new AsyncLocalStorage();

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
