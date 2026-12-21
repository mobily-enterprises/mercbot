import { syncCollection } from "tsdav";
import { ConnectedAppError, appBusy, troubleAt, unanswered } from "./connectedApps.js";

// What CalDAV and CardDAV providers share (caldavApps.js, carddavApps.js, plan item 12): the account's key (HTTP Basic
// and its home, davCredentials.js), the rule that every address used is the home's origin (an app's script passes ids
// back, so one pointing anywhere else is refused before the password is sent with it), and WebDAV sync (RFC 6578) a
// page at a time.

export const headersOf = (key, extra = {}) => ({ authorization: key.token, ...extra });

/** Each service's collections, and the app a person looks in. */
const KINDS = Object.freeze({
  CalDAV: { whole: "calendar", app: "calendar app" },
  CardDAV: { whole: "address book", app: "contacts app" }
});

/**
 * A change the server may or may not have made (`what` happened instead of its answer): looked at before it's tried
 * again, as trying again could make it twice.
 */
const unsure = (what, service, status) => new ConnectedAppError(
  `${what}, so it isn't known whether this was done. Read it again, or look in the ${KINDS[service].app}, before trying it ` +
    "again: trying again could do it twice.",
  { unsure: true, status }
);

/**
 * A DAV server's refusal (its HTTP status), in words a bot passes on and a person acts on (the calendar layer shows them
 * as the calendar's problem), never the bare status: a password turned down, something this account may not do, a
 * calendar or address book gone, or the server's own trouble, which a change may have been made through all the same.
 * @param {number} status
 * @param {"CalDAV" | "CardDAV"} service
 * @param {{ change?: boolean }} [request] `change`: the request writes
 */
export function davRefusal(status, service, { change = false } = {}) {
  const server = `The ${service} server`;
  if (status === 401) {
    return new ConnectedAppError(
      `${server} turned down this account's password, so nothing was done: it may have been changed or withdrawn. Its details ` +
        "are entered again in Connect accounts.",
      { status }
    );
  }
  if (status === 403) {
    return new ConnectedAppError(change
      ? `${server} doesn't let this account change that (it may be shared with it to read only), so nothing was changed.`
      : `${server} doesn't let this account read that, so nothing was read.`, { status });
  }
  if (status === 404 || status === 410) {
    return new ConnectedAppError(`That ${KINDS[service].whole} isn't on the ${service} server any more: list them again, and use the ids they give.`, { status });
  }
  if (status >= 500) return change ? unsure(`${server} had a problem just now`, service, status) : troubleAt(server, status);
  return new ConnectedAppError(`${server} refused this (it answered ${status}).`, { status });
}

// What tsdav throws when an answer it read wasn't what it should be (a member it couldn't read, a list it couldn't parse).
const LIBRARY_FAILED = /^(Collection query|Calendar discovery|Address book discovery|Calendar object fetch|VCard fetch|Collection sync multi-get) failed/u;

/**
 * What went wrong with a request to a DAV server, in words (davRefusal's, or for no answer connectedApps.js
 * `unanswered`'s), never fetch's or tsdav's own ("fetch failed", "Collection query failed: 500 . Raw response: …"),
 * which is logged with the server's name (`host`) instead; a busy account (D-96) and a refusal already in words go up
 * as they are, and anything else (a fault of Mercbot's own) too, so it isn't hidden.
 * @param {unknown} error
 * @param {"CalDAV" | "CardDAV"} service
 * @param {{ change?: boolean, host?: string }} [request]
 */
export function davTrouble(error, service, { change = false, host = "" } = {}) {
  if (error instanceof ConnectedAppError || appBusy(error)) return error;
  const server = `The ${service} server`;
  const { code: given, message = "" } = /** @type {{ code?: unknown, message?: string }} */ (error || {});
  // A system error's code ("ECONNREFUSED"), never a DOMException's number.
  const code = typeof given === "string" ? given : "";
  console.warn(`The ${service} server ${host} failed: ${code} ${message}`.replace(/\s+/gu, " "));
  const said = unanswered(error, server, { change });
  if (said !== error) return /** @type {ConnectedAppError} */ (said).unsure ? unsure(`${server} didn't answer in time`, service) : said;
  // An answer past the cap (davCredentials.js cappedFetch, coded integrations_answer_too_big) names the host in its own
  // words, so it's said in Mercbot's before any other integrations_ refusal is passed on as it is (2026-12-06).
  if (/sent more than \d+ MB in one answer/u.test(message)) return new ConnectedAppError(`${server} sent more in one answer than Mercbot reads, so it was left unread.`);
  // A redirect to plain http (davCredentials.js cappedFetch) already says so in words.
  if (String(code).startsWith("integrations_")) return new ConnectedAppError(message);
  if (code === "PRIVATE_ADDRESS") return new ConnectedAppError(`${server}'s address now leads into a private network, so Mercbot doesn't reach it.`);
  if (LIBRARY_FAILED.test(message)) return new ConnectedAppError(`${server} gave an answer Mercbot couldn't read just now. Try again in a few minutes.`);
  return error;
}

/**
 * `work`, whatever fails in it said in words (davTrouble): every request a CalDAV or CardDAV provider makes goes
 * through it, so a bot, an app's script and the calendar layer never read fetch's or tsdav's own words.
 * @template T
 * @param {{ api: string }} key the account's, whose server is named in the log
 * @param {"CalDAV" | "CardDAV"} service
 * @param {() => Promise<T>} work
 * @param {{ change?: boolean }} [request]
 * @returns {Promise<T>}
 */
export async function davWork(key, service, work, { change = false } = {}) {
  try {
    return await work();
  } catch (error) {
    throw davTrouble(error, service, { change, host: URL.canParse(String(key?.api)) ? new URL(String(key.api)).host : "" });
  }
}

/**
 * The account's fetch for a listing or a report (PROPFIND, a query, a multiget), whose failed answer tsdav would read as
 * an empty list, or throw with the server's raw text: refused here, in words (davRefusal), before tsdav sees it.
 * @param {{ fetch: typeof fetch }} key
 * @param {"CalDAV" | "CardDAV"} service
 * @returns {typeof fetch}
 */
export const listingFetch = (key, service) => async (url, init) => {
  const response = await key.fetch(url, init);
  if (response.status < 400) return response;
  await response.body?.cancel().catch(() => {});
  throw davRefusal(response.status, service);
};
/** The statuses a server refuses a sync token it forgot with. */
const FORGOTTEN = Object.freeze([403, 409, 410]);

/** The text of a DAV property as tsdav parses it: a string, or `{ _text }`. */
export const textOf = (value) => (typeof value === "string" ? value : value?._text ?? value?._cdata ?? "");

/**
 * An address of the account's own server, or a refusal naming what it was meant to be: never the password sent anywhere
 * else.
 * @param {{ api: string }} key
 * @param {string} address
 * @param {string} what "a calendar or an event", "an address book or a contact"
 * @param {string} service "CalDAV", "CardDAV"
 */
export function ownAddress(key, address, what, service) {
  const home = new URL(String(key.api || ""));
  let url;
  try {
    url = new URL(String(address || ""), home);
  } catch {
    url = null;
  }
  if (!url || url.origin !== home.origin) throw new ConnectedAppError(`That isn't ${what} of this ${service} account: list them, and use the ids they give.`);
  return url.href;
}

/**
 * What one of a server's objects says, read by `read` (its iCalendar or vCard text parsed), or `none` when it can't be
 * read: a person's server may keep one broken, which must never stop the rest of a calendar or address book coming,
 * nor every later read at the same place. `read` only parses, so whatever it throws is the object's own fault.
 * @template T
 * @param {() => T} read
 * @param {T} none
 */
export function unlessBroken(read, none) {
  try {
    return read();
  } catch {
    return none;
  }
}

/**
 * One object's address (an event's or a contact's own file) of the account's own server, or a refusal: an id is taken
 * back from a bot or a script, and a collection's address (a calendar, an address book, the home) in its place would
 * have a change or a removal take the collection whole. A collection's address ends in "/".
 * @param {{ api: string }} key
 * @param {string} address
 * @param {{ what: string, one: string, whole: string, service: string }} words "a calendar or an event", "event",
 *   "calendar", "CalDAV"
 */
export function ownObject(key, address, { what, one, whole, service }) {
  const href = ownAddress(key, address, what, service);
  if (new URL(href).pathname.endsWith("/")) throw new ConnectedAppError(`${href} is a whole ${whole}, not one ${one}: list its ${one}s, and use the ids they give.`);
  return href;
}

/**
 * One page of a collection's changes (RFC 6578): from `syncToken`, or every member without one. The list of changes is
 * read again from the same token on each page (a server's sync list can't be asked for a page at a time) and taken on
 * after the last address handed out, so the token kept at the end is the first page's and nothing changed meanwhile is
 * lost (a member changed twice just comes twice). A refusal of the token answers for
 * the collection itself, a member gone since it 404 for its own address. Answers `{ expired }`, or the page's members
 * (`{ href, gone, etag }`, sorted by address) with `nextPageToken` and `syncToken` as Google's changes answer them.
 * @param {{ token: string, fetch: typeof fetch, api: string }} key
 * @param {string} url the collection's own address, already checked
 * @param {{ syncToken?: string, pageToken?: string, size: number, own: (address: string) => string, service: string }} read
 */
export async function syncPage(key, url, { syncToken = "", pageToken = "", size, own, service }) {
  const since = syncToken || undefined;
  const answers = await syncCollection({ url, props: { "d:getetag": {} }, syncLevel: 1, syncToken: since, headers: headersOf(key), fetch: key.fetch });
  const refused = answers.length === 1 && answers[0].status >= 400 && (!answers[0].href || own(answers[0].href) === url);
  // A token the server no longer knows is 403 (RFC 6578's valid-sync-token), 409 or 410; any other refusal is a passing
  // failure, said as such and tried again, never a reason to read everything again.
  if (syncToken && refused && FORGOTTEN.includes(answers[0].status)) return { expired: true };
  if (refused) throw davRefusal(answers[0].status, service);
  const cut = pageToken.lastIndexOf("|");
  const firstToken = pageToken ? pageToken.slice(0, cut) : textOf(answers[0]?.raw?.multistatus?.syncToken);
  // A page goes on after the last member the one before handed out (an address; an older page token kept an offset):
  // a member removed meanwhile never moves the rest along and skips one.
  const after = pageToken ? pageToken.slice(cut + 1) : "";
  const members = answers
    .filter((answer) => answer.href && own(answer.href) !== url)
    .map((answer) => ({ href: own(answer.href), gone: answer.status === 404, etag: textOf(answer.props?.getetag) }))
    .sort((a, b) => a.href.localeCompare(b.href));
  const rest = /^\d+$/u.test(after) ? members.slice(Number(after)) : members.filter((member) => !after || member.href > after);
  const page = rest.slice(0, size);
  const more = rest.length > size;
  return {
    expired: false,
    members: page,
    nextPageToken: more ? `${firstToken}|${page.at(-1).href}` : "",
    syncToken: more ? "" : firstToken
  };
}
