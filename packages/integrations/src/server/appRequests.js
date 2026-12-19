import { appRequestsEnd, appWaiting } from "@local/account/app-waits";
import { ConnectionError } from "./oauth.js";

// Every request Mercbot sends to a connected account's app (D-96) goes through that account's own fetch, made here: the
// bots' tools for Google, Microsoft, GitHub and Sedna, the general connector's apps, and Sedna's checks in Connect apps.
// Each request waits its turn in the account's Request pace, kept in PostgreSQL (plugin_account_turns) so that every
// server shares it (D-15), and an app's busy answer holds every request of the account off, on every server, for as
// long as the app asks (held_until, so a wait inside it is said as the app's, and any other as the account's pace).
//
// Each app's plugin.json declares its service's published limit, `limits: { requests, seconds }` (with `source` and
// `says`, where the number comes from). The pace an owner or admin chooses in Connect apps uses a share of it: Gentle a
// tenth, Normal (the default, for every connection that never chose one) four tenths, Fast nine tenths. Half of that share
// may go at once; the other half is spread evenly over the limit's window, so no window ever holds more than the share.
// Making a key (an hourly token, a renewal) isn't paced: it happens once an hour at most.
//
// A request ends with its signal, as fetch's own does: the one it gives (`init.signal`) and the end of the work sending it
// (appWaits.js endingAppRequests: a bot's tool call, which its turn's Stop ends, D-172). One whose signal has aborted takes
// no turn and sends nothing; one waiting its turn stops waiting at once, with the signal's reason, and isn't sent.

/** Each Request pace's share of the app's own limit. */
export const PACES = Object.freeze({ gentle: 0.1, normal: 0.4, fast: 0.9 });
/** The pace of a connection that never chose one: Normal, so no app makes a bot's ordinary step wait (D-96, 19 Dec). */
export const DEFAULT_PACE = "normal";
// The share of a pace's allowance that may go at once, without waiting its turn: a search and the messages it found.
const BURST_SHARE = 0.5;
// A request waits its turn this long at most; beyond it, the caller hears when the next request goes, and why.
const WAIT_MAX_MS = 20000;
// A busy answer asking for this long or less is waited out once, in turn; a longer one is reported at once.
const WAIT_OUT_MAX_S = 10;
// A busy answer that doesn't say for how long holds requests off this long; no hold-off is longer than an hour.
const BUSY_DEFAULT_S = 5;
const BUSY_MAX_S = 3600;
// An app whose plugin.json names no limit: one request a second.
const UNKNOWN_LIMITS = Object.freeze({ requests: 60, seconds: 60 });
/**
 * Waiting a turn: this module's own timer, which a test moves (tests/support/moduleClock.mjs) rather than waiting it out.
 * It ends when `signal` aborts, rejecting with its reason as fetch does, and its timer is cleared.
 * @param {number} ms
 * @param {AbortSignal | undefined} signal
 */
function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const stopped = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stopped);
      resolve();
    }, ms);
    signal?.addEventListener("abort", stopped, { once: true });
  });
}

/** What ends a request: the signal it gives, the end of the work sending it (endingAppRequests), both, or nothing. */
function endOf(given) {
  const signals = [given, appRequestsEnd()].filter(Boolean);
  return signals.length > 1 ? AbortSignal.any(signals) : signals[0];
}

/** The pace an account uses: the one chosen in Connect apps, or Normal. */
export const paceOf = (account) => (Object.hasOwn(PACES, String(account?.pace)) ? String(account.pace) : DEFAULT_PACE);

/**
 * How a pace spaces an app's requests: `burst` may go at once, then one every `everyMs`. In any window of the app's
 * limit, `burst` plus the spread ones never pass the pace's share of it. `everyMs` is rounded up to a whole millisecond,
 * as each turn is kept (a timestamp), so keeping it never shortens the spacing.
 * @param {{ requests?: number, seconds?: number } | null | undefined} limits plugin.json's
 * @param {string} pace
 */
export function spacing(limits, pace) {
  const requests = Number(limits?.requests) > 0 ? Number(limits.requests) : UNKNOWN_LIMITS.requests;
  const seconds = Number(limits?.seconds) > 0 ? Number(limits.seconds) : UNKNOWN_LIMITS.seconds;
  const allowed = requests * PACES[pace in PACES ? pace : DEFAULT_PACE];
  const burst = Math.max(1, Math.floor(allowed * BURST_SHARE));
  return { burst, everyMs: Math.ceil((seconds * 1000) / (allowed * (1 - BURST_SHARE))) };
}

/**
 * A wait as a person reads it: seconds below two minutes, whole minutes below two hours, then hours; each rounded up, so
 * the wait said is never shorter than the one asked.
 * @param {number} seconds
 */
function waitWords(seconds) {
  const count = (amount, unit) => `${amount} ${unit}${amount === 1 ? "" : "s"}`;
  if (seconds < 120) return count(seconds, "second");
  if (seconds < 7200) return count(Math.ceil(seconds / 60), "minute");
  return count(Math.ceil(seconds / 3600), "hour");
}

/**
 * No request can go to the app for now: nothing was done, and the caller says when to try again. `why` is whose wait it
 * is: `busy`, the app itself asked to wait; `pace`, the account's own Request pace has no turn for it sooner, which is
 * Mercbot's choice, never said as the app being busy.
 */
export class AppBusyError extends ConnectionError {
  /**
   * @param {string} app
   * @param {number} seconds
   * @param {"busy" | "pace"} [why]
   */
  constructor(app, seconds, why = "busy") {
    const words = waitWords(seconds);
    const message =
      why === "pace" ? `Keeping to your Request pace for ${app}: next request in ${words}.` : `${app} is busy: try again in ${words}.`;
    super(503, `${message} Nothing was done.`, { code: "integrations_app_busy", params: { app, seconds, why } });
    this.app = app;
    this.seconds = seconds;
    this.why = why;
  }
}

/** Seconds a Retry-After asks for: a number of seconds or an HTTP date (read against `at`); null when it says nothing usable. */
function retryAfter(value, at) {
  if (value == null || value === "") return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  const until = Date.parse(String(value));
  return Number.isFinite(until) ? Math.max(0, Math.ceil((until - at) / 1000)) : null;
}

/**
 * Seconds until a rate limit's window starts again, once no request is left in it (x-ratelimit-remaining: 0): GitHub's
 * x-ratelimit-reset is a moment (Unix seconds, read against `at`), Calendly's the seconds left. Null when requests are left
 * or it doesn't say.
 * @param {Headers} headers
 * @param {number} at now, in ms
 */
function untilReset(headers, at) {
  const reset = Number(headers.get("x-ratelimit-reset"));
  if (headers.get("x-ratelimit-remaining") !== "0" || !(reset > 0)) return null;
  return Math.max(1, Math.ceil(reset > 1e9 ? reset - at / 1000 : reset));
}

/**
 * Whether an answer is the app saying it's busy, and for how many seconds, by each service's published signal: 429 from
 * any app; 529 (Notion's overload); 503 with a Retry-After (Microsoft Graph, SharePoint); a 403 with a Retry-After or no
 * requests left (GitHub); a 403 Google names as a rate limit (rateLimitExceeded, userRateLimitExceeded). Null otherwise.
 * @param {Response} response
 * @param {number} [at] now, in ms: the pacer's own clock, which a date the app names is read against
 */
export async function busyFor(response, at = Date.now()) {
  const { status, headers } = response;
  const asked = retryAfter(headers.get("retry-after"), at) ?? untilReset(headers, at);
  const seconds = (found) => Math.min(BUSY_MAX_S, Math.max(1, found ?? BUSY_DEFAULT_S));
  if (status === 429 || status === 529) return seconds(asked);
  if (status === 503 && asked !== null) return seconds(asked);
  if (status !== 403) return null;
  if (asked !== null) return seconds(asked);
  const body = await response.clone().json().catch(() => null);
  const reasons = (body?.error?.errors || []).map((entry) => entry?.reason);
  return reasons.some((reason) => reason === "rateLimitExceeded" || reason === "userRateLimitExceeded") ? seconds(null) : null;
}

/**
 * The paced way to every connected account's app.
 * @param {object} dependencies
 * @param {object} dependencies.turns the plugin_account_turns handle: each account's next turn
 * @param {(reason: string) => object} dependencies.systemContext the feature's system scope
 * @param {() => number} [dependencies.now]
 */
export function createAppRequests({ turns, systemContext, now = Date.now }) {
  // A turn is taken on its own, outside any transaction the caller holds, so a slow call never keeps the row locked.
  const scope = () => ({ context: systemContext("pace the requests a connected account sends to its app (D-96)") });
  /** Runs `work(row, txOptions)` with the account's turn row locked, made now when it has none. */
  const withTurn = (accountId, work) => turns.lockOrCreate({ id: String(accountId), nextAt: new Date(now()).toISOString() }, scope(), work);

  /**
   * Takes the account's next turn, by the pace's spacing: how long to wait for it, in ms, and why: `busy` while the app's
   * own hold-off is in force, else `pace`. A turn further off than a caller waits is not taken: `refused`, in seconds. A
   * request carrying `weight` calls (an app's batch) takes that many turns: the next request is spaced after all of them.
   */
  function take(accountId, { burst, everyMs }, weight = 1) {
    return withTurn(accountId, async (row, txOptions) => {
      const at = now();
      const next = new Date(row.nextAt).getTime() || at;
      const sendAt = Math.max(at, next - (burst - 1) * everyMs);
      const why = (new Date(row.heldUntil || 0).getTime() || 0) > at ? "busy" : "pace";
      if (sendAt - at > WAIT_MAX_MS) return { refused: Math.ceil((sendAt - at) / 1000), why };
      await turns.patch(String(accountId), { nextAt: new Date(Math.max(next, at) + everyMs * weight).toISOString() }, { ...txOptions, returning: "none" });
      return { waitMs: sendAt - at, why };
    });
  }

  /**
   * The app asked to wait `seconds`: no request of the account goes before then, on any server, and a wait until then is
   * the app's (`heldUntil`).
   */
  function holdOff(accountId, { burst, everyMs }, seconds) {
    return withTurn(accountId, async (row, txOptions) => {
      const held = now() + seconds * 1000;
      const until = held + (burst - 1) * everyMs;
      const heldUntil = new Date(Math.max(held, new Date(row.heldUntil || 0).getTime() || 0)).toISOString();
      const nextAt = new Date(Math.max(until, new Date(row.nextAt).getTime() || 0)).toISOString();
      await turns.patch(String(accountId), { nextAt, heldUntil }, { ...txOptions, returning: "none" });
    });
  }

  /**
   * The account's own fetch: every request waits its turn, and a busy answer holds the account's requests off for as long
   * as the app asks; one asking for WAIT_OUT_MAX_S or less is waited out once (the app did nothing, so trying again is
   * safe), else, and when it's busy again, an AppBusyError. A 503 to a change is the exception: the app may have made it,
   * so the requests are held off and the answer is the caller's, never sent again. Any other answer is the caller's, as
   * fetch gives it. `init.turns` (a whole number, 1 unless given) is how many of the app's calls one request carries, such
   * as Gmail's batch of a page's messages: it takes that many turns, as the app counts each call (D-96), and isn't sent.
   * @param {{ id: string, pace?: string | null }} account
   * @param {{ name: string, limits?: { requests?: number, seconds?: number } } | null} plugin
   * @param {typeof fetch} [via] how the app is reached: fetch, or the general connector's publicFetch
   * @returns {typeof fetch}
   */
  function fetchFor(account, plugin, via = (...args) => globalThis.fetch(...args)) {
    const app = plugin?.name || "The app";
    const spaced = spacing(plugin?.limits, paceOf(account));
    // Each wait is told first (appWaiting), so a bot's status line can say the app is holding its step up: a wait
    // inside the app's hold-off (a busy answer, this request's or another's) is the app's, any other the account's pace.
    // A request whose signal aborted takes no turn. One aborted while its turn is taken, or while it waits for it, leaves
    // the turn taken: giving it back would move every turn taken after it, on every server, so the account's next request
    // waits as if it had gone.
    const inTurn = async (weight, signal) => {
      signal?.throwIfAborted();
      const turn = await take(account.id, spaced, weight);
      if (turn.refused) throw new AppBusyError(app, turn.refused, turn.why);
      signal?.throwIfAborted();
      if (turn.waitMs > 0) {
        appWaiting(app, turn.why, turn.waitMs);
        await wait(turn.waitMs, signal);
      }
    };
    return async (url, given) => {
      const { turns: calls, ...init } = given || {};
      const weight = Math.max(1, Math.floor(Number(calls) || 1));
      const change = !["GET", "HEAD"].includes(String(init.method || "GET").toUpperCase());
      // The app's fetch is given the request's end as its own signal, so one under way when it aborts ends too.
      const signal = endOf(init.signal);
      const sent = signal ? { ...init, signal } : given ? init : undefined;
      for (let attempt = 0; ; attempt += 1) {
        await inTurn(weight, signal);
        const response = await via(url, sent);
        const seconds = await busyFor(response, now());
        if (seconds === null) return response;
        await holdOff(account.id, spaced, seconds);
        if (change && response.status === 503) return response;
        await response.body?.cancel().catch(() => {});
        if (attempt > 0 || seconds > WAIT_OUT_MAX_S) throw new AppBusyError(app, seconds);
      }
    };
  }

  return Object.freeze({ fetchFor });
}
