import { ConnectedAppError, hasDotSegment, missingAt, troubleAt, unanswered } from "./connectedApps.js";

// The one way bots call Microsoft Graph (D-31), with the person's hourly key from Connect apps, and what a refusal tells
// the bot: one call, or several in one `$batch`. Every request goes through the account's own fetch (`key`, an AppKey),
// in its Request pace (D-96).

const GRAPH = "https://graph.microsoft.com/v1.0/me";
export const GRAPH_ORIGIN = "https://graph.microsoft.com";

/**
 * An address in Graph, refused when a segment of its path is "." or ".." (hasDotSegment), or when it is a whole address
 * of anywhere but Graph: a next page or a delta link comes back from an app's script or a bot as a page or sync token,
 * and the account's key goes with every request.
 * @param {string} url a path under /me, or an address Graph gave (its next page)
 */
export function graphUrl(url) {
  if (hasDotSegment(url)) {
    throw new ConnectedAppError("An id, name or folder can't be \".\" or \"..\".");
  }
  if (!url.startsWith("/") && !url.startsWith("?")) {
    let origin = "";
    try {
      origin = new URL(url).origin;
    } catch {
      origin = "";
    }
    if (origin !== GRAPH_ORIGIN) throw new ConnectedAppError("That isn't an address Microsoft gave: start again with none.");
    return url;
  }
  return `${GRAPH}${url}`;
}

/**
 * One Graph call; a refusal throws what the bot should say.
 * @param {import("./connectedApps.js").AppKey} key
 * @param {string} url
 * @param {RequestInit & { turns?: number, writes?: boolean }} [options] `writes`: whether it changes anything, when its
 *   method doesn't say (a $batch of reads is a POST)
 */
export async function call(key, url, { writes, ...options } = {}) {
  const change = writes ?? !["GET", "HEAD"].includes(String(options.method || "GET").toUpperCase());
  const response = await key.fetch(graphUrl(url), {
    ...options,
    headers: { authorization: `Bearer ${key.token}`, "content-type": "application/json", ...options.headers },
    signal: AbortSignal.timeout(30000)
  }).catch((error) => {
    throw unanswered(error, "Microsoft", { change });
  });
  const body = response.status === 202 || response.status === 204 ? {} : await readBody(response, change);
  const refused = refusal(response.status, body, change);
  if (refused) throw refused;
  return body;
}

/**
 * An answer's JSON: {} when it has none; an answer cut off before its end (the connection dropped, or the wait ran out)
 * throws as one that never came, never read as an empty list.
 */
async function readBody(response, change) {
  try {
    return await response.json();
  } catch (error) {
    const late = unanswered(error, "Microsoft", { change });
    if (late !== error) throw late;
    return {};
  }
}

/**
 * What a Graph answer that isn't one to use throws (the bot's words, and the person's where they read it), or null.
 * Microsoft's trouble (5xx) is said in Mercbot's words (troubleAt), and to a change it leaves unknown whether it was made.
 */
function refusal(status, body, change = false) {
  if (status === 401) return new ConnectedAppError("Microsoft refused: the connection may need signing in again in Connect accounts.");
  if (status === 403) {
    return new ConnectedAppError(
      "This Microsoft account didn't allow this access when it was signed in, or its organisation blocks it. Ask the person to sign it in again in Connect accounts and allow everything.",
      {
        person: "Microsoft refused: this account didn't allow it when it was signed in, or its organisation blocks it. Sign it in " +
          "again in Connect accounts and allow everything it asks, then try again."
      }
    );
  }
  if (status >= 500) return troubleAt("Microsoft", status, change);
  if (status === 404) return missingAt("Microsoft");
  // An answer with no words of its own is said plainly, never as its bare status code; the status stays on the error
  // for a caller that reads it (a delta link Graph forgot is 410).
  if (status < 200 || status > 299) return new ConnectedAppError(body?.error?.message || "Microsoft refused this without saying why.", { status });
  return null;
}

/** Graph's batch: up to 20 of its calls in one request, each answered as its own (JSON batching). */
const GRAPH_BATCH = "https://graph.microsoft.com/v1.0/$batch";
const GRAPH_BATCH_MOST = 20;

/**
 * Several Graph calls in one request for every 20 (Graph's `$batch`), never a request for each: `{ method, url, body }`,
 * `url` under /me. Each is answered as `call` answers it: its body, or the ConnectedAppError `call` would throw for it.
 * The request takes as many turns of the account's Request pace as it holds calls (D-96): Graph counts each.
 * @param {import("./connectedApps.js").AppKey} key
 * @param {Array<{ method: string, url: string, body?: object }>} calls
 * @returns {Promise<Array<object | ConnectedAppError>>} in the order of `calls`
 */
export async function graphBatch(key, calls) {
  if (calls.some((entry) => hasDotSegment(entry.url))) throw new ConnectedAppError("An id, name or folder can't be \".\" or \"..\".");
  const answers = [];
  for (let start = 0; start < calls.length; start += GRAPH_BATCH_MOST) {
    const some = calls.slice(start, start + GRAPH_BATCH_MOST);
    const requests = some.map((entry, index) => ({
      id: String(index),
      method: entry.method,
      url: `/me${entry.url}`,
      ...(entry.body ? { body: entry.body, headers: { "content-type": "application/json" } } : {})
    }));
    const writes = some.some((entry) => method(entry) !== "GET");
    const { responses = [] } = await call(key, GRAPH_BATCH, { method: "POST", body: JSON.stringify({ requests }), turns: some.length, writes });
    const byId = new Map(responses.map((entry) => [String(entry.id), entry]));
    answers.push(...some.map((_, index) => {
      const answer = byId.get(String(index));
      if (!answer) return new ConnectedAppError("Microsoft left out part of its answer. Try again in a few minutes.");
      return refusal(Number(answer.status), answer.body || {}, method(some[index]) !== "GET") || answer.body || {};
    }));
  }
  return answers;
}

/** A batch call's method, as Graph reads it. */
const method = (entry) => String(entry.method || "GET").toUpperCase();

/** Every answer of a batch, or the first refusal among them, thrown. */
export const allDone = (answers) => {
  const refused = answers.find((answer) => answer instanceof ConnectedAppError);
  if (refused) throw refused;
  return answers;
};
