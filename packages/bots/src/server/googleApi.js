// The one way bots call Google's own APIs (D-31), with the person's hourly key from Connect apps,
// and what a refusal tells the bot. Every request goes through the account's own fetch, in its Request pace (D-96).

import { randomUUID } from "node:crypto";
import { ConnectedAppError, hasDotSegment, missingAt, troubleAt, unanswered } from "./connectedApps.js";

/** @typedef {import("./connectedApps.js").AppKey} AppKey */

const DOT_SEGMENT = "An id, name or folder can't be \".\" or \"..\".";

/**
 * A call to one of Google's APIs with the person's key; a refusal throws what the bot should say.
 * @param {AppKey} key
 * @param {string} url
 * @param {RequestInit} [options]
 */
export async function call(key, url, options = {}) {
  if (hasDotSegment(url)) {
    throw new ConnectedAppError(DOT_SEGMENT);
  }
  const change = isChange(options.method);
  const response = await key.fetch(url, {
    ...options,
    headers: { authorization: `Bearer ${key.token}`, "content-type": "application/json", ...options.headers },
    signal: AbortSignal.timeout(30000)
  }).catch((error) => {
    throw unanswered(error, "Google", { change });
  });
  const body = await readBody(response, change);
  const refused = refusal(response.status, body, change);
  if (refused) throw refused;
  return body;
}

/** Whether a request writes: anything but GET or HEAD. */
const isChange = (method) => !["GET", "HEAD"].includes(String(method || "GET").toUpperCase());

/**
 * An answer's JSON: {} when it has none (a DELETE's empty answer); an answer cut off before its end (the connection
 * dropped, or the wait ran out) throws as one that never came, never read as an empty list.
 */
async function readBody(response, change) {
  try {
    return await response.json();
  } catch (error) {
    const late = unanswered(error, "Google", { change });
    if (late !== error) throw late;
    return {};
  }
}

/** Gmail's batch endpoint: several of its calls in one request, each answered as its own (a multipart answer). */
const GMAIL_BATCH = "https://gmail.googleapis.com/batch/gmail/v1";
/** The most calls one batch carries: Gmail takes 100 and advises 50 at most, past which it starts refusing them. */
export const BATCH_MOST = 50;

/**
 * Several of Gmail's reads in one request for every BATCH_MOST (Gmail's batch endpoint), never a request for each: a
 * page of new mail, a search's or a list's messages are one request however many they hold. Each is answered as `call`
 * answers it: its body, or the ConnectedAppError `call` would throw for it, with its status (a message deleted meanwhile
 * is 404), for the caller to judge. A batch refused whole throws as `call` does.
 * @param {AppKey} key
 * @param {string[]} paths Gmail's own, from /gmail/v1/, each read with GET
 * @returns {Promise<Array<object | ConnectedAppError>>} in the order of `paths`
 */
export const batchGet = (key, paths) => batchCalls(key, paths.map((path) => ({ method: "GET", path })));

/**
 * Several of Gmail's calls (GET, or a POST that takes no body, such as a message's trash) in one request for every
 * BATCH_MOST, each answered as batchGet's are. The request takes as many turns of the account's Request pace as it holds
 * calls (D-96, `turns`): Gmail counts each against the account's quota.
 * @param {AppKey} key
 * @param {Array<{ method: "GET" | "POST", path: string }>} calls
 * @returns {Promise<Array<object | ConnectedAppError>>} in the order of `calls`
 */
export async function batchCalls(key, calls) {
  if (calls.some((entry) => hasDotSegment(entry.path))) throw new ConnectedAppError(DOT_SEGMENT);
  const answers = [];
  for (let start = 0; start < calls.length; start += BATCH_MOST) {
    answers.push(...(await oneBatch(key, calls.slice(start, start + BATCH_MOST))));
  }
  return answers;
}

/** One batch of at most BATCH_MOST calls: each part named by its place, and its answer found by that name. */
async function oneBatch(key, calls) {
  const change = calls.some((entry) => isChange(entry.method));
  const boundary = `mercbot-${randomUUID()}`;
  const body = calls.map(({ method, path }, index) =>
    `--${boundary}\r\nContent-Type: application/http\r\nContent-ID: <item-${index}>\r\n\r\n${method} ${path}\r\n\r\n`).join("") +
    `--${boundary}--\r\n`;
  const response = await key.fetch(GMAIL_BATCH, {
    method: "POST",
    headers: { authorization: `Bearer ${key.token}`, "content-type": `multipart/mixed; boundary=${boundary}` },
    body,
    turns: calls.length,
    signal: AbortSignal.timeout(30000)
  }).catch((error) => {
    throw unanswered(error, "Google", { change });
  });
  if (!response.ok) throw refusal(response.status, await response.json().catch(() => ({})), change);
  const text = await response.text().catch((error) => {
    throw unanswered(error, "Google", { change });
  });
  const answered = batchAnswers(text, response.headers.get("content-type"), change);
  return calls.map((_, index) => answered.get(`item-${index}`) || new ConnectedAppError("Google left out part of its answer. Try again in a few minutes."));
}

/** The text before and after the first blank line (a part's headers, then what follows them). */
const afterHeaders = (text) => {
  const blank = /\r?\n\r?\n/u.exec(text);
  return blank ? [text.slice(0, blank.index), text.slice(blank.index + blank[0].length)] : [text, ""];
};

/**
 * A batch's answers by the name each part was asked with (`<response-item-0>` answers `<item-0>`): each one's body, or
 * the refusal `call` would throw for it, or Google's trouble (troubleAt) for a body that can't be read.
 * @param {string} text the multipart answer
 * @param {string | null} type its content type, which names the boundary
 * @param {boolean} [change] its calls write
 * @returns {Map<string, object | ConnectedAppError>}
 */
function batchAnswers(text, type, change = false) {
  const answered = new Map();
  const boundary = /boundary="?([^";\s]+)"?/iu.exec(String(type || ""))?.[1];
  if (!boundary) return answered;
  for (const part of text.split(`--${boundary}`)) {
    const [head, http] = afterHeaders(part.replace(/^\r?\n/u, ""));
    const name = /content-id:\s*<response-([^>]+)>/iu.exec(head)?.[1];
    if (!name) continue;
    const [statusLine, json] = afterHeaders(http);
    const status = Number(/^HTTP\/[\d.]+\s+(\d{3})/u.exec(statusLine.trim())?.[1]) || 0;
    // A part whose answer can't be read (Gmail garbled it) failed as Google's trouble does, never an empty answer; one
    // answered with nothing is {} (Gmail's 204s).
    let body = null;
    try {
      body = JSON.parse(json.trim() || "{}");
    } catch {
      body = null;
    }
    answered.set(name, body ? refusal(status, body, change) || body : refusal(status, {}, change) || troubleAt("Google", status, change));
  }
  return answered;
}

/**
 * What a Google answer that isn't one to use throws (the bot's words, and the person's where they read it), or null for
 * one that is. Google's trouble (5xx) is said in Mercbot's words, never its own ("Backend Error"); to a change it
 * leaves unknown whether the change was made (`unsure`), so it's looked at before it's tried again.
 * @param {number} status
 * @param {{ error?: { message?: string } }} body
 * @param {boolean} [change] the request wrote
 */
function refusal(status, body, change = false) {
  if (status === 403 && /insufficient/iu.test(body.error?.message || "")) {
    return new ConnectedAppError(
      "This account didn't allow this access when it was signed in (a box on Google's screen was left unticked). Ask the person to sign it in again in Connect accounts and allow everything, or use another connected account.",
      {
        person: "Google refused: this account didn't allow it when it was signed in (a box on Google's screen was left unticked). " +
          "Sign it in again in Connect accounts and allow everything it asks, then try again."
      }
    );
  }
  if (status === 401) return new ConnectedAppError("Google refused: the connection may need signing in again in Connect accounts.");
  // Any other refusal says what Google said, so the bot doesn't send the person to sign in for nothing.
  if (status === 403) {
    return new ConnectedAppError(`Google refused: ${body.error?.message || "this isn't allowed for this account"}.`);
  }
  if (status >= 500) return troubleAt("Google", status, change);
  if (status === 404) return missingAt("Google");
  // An answer with no words of its own is said plainly, never as its bare status code; the status stays on the error
  // for a caller that reads it (a mailbox history Gmail forgot is 404).
  if (status < 200 || status > 299) return new ConnectedAppError(body.error?.message || "Google refused this without saying why.", { status });
  return null;
}
