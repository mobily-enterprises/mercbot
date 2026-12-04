import { syncCollection } from "tsdav";
import { ConnectedAppError } from "./connectedApps.js";

// What CalDAV and CardDAV providers share (caldavApps.js, carddavApps.js, plan item 12): the account's key (HTTP Basic
// and its home, davCredentials.js), the rule that every address used is the home's origin (an app's script passes ids
// back, so one pointing anywhere else is refused before the password is sent with it), and WebDAV sync (RFC 6578) a
// page at a time.

export const headersOf = (key, extra = {}) => ({ authorization: key.token, ...extra });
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
  if (refused) throw new ConnectedAppError(`The ${service} server answered ${answers[0].status} reading the changes.`);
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
