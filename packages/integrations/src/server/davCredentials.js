import { publicFetch } from "@local/account/public-address";
import { fetchHomeUrl, fetchPrincipalUrl, serviceDiscovery } from "tsdav";
import { CREDENTIALS_REFUSED } from "./credentials.js";
import { ConnectionError } from "./oauth.js";

// Calendars (CalDAV) and address books (CardDAV) on any server that speaks the open standards, connected with a server
// address, a username and an app password (plan item 12): iCloud, Fastmail, Nextcloud and the rest. A person's own
// account (`home: false`), as their Google one is. Checked before anything is saved: the server found from a bare domain
// by RFC 6764's well-known address, then the person's principal and their calendar or address book home, which is kept
// with the credentials and is the address the key is for (`api`). Every request, here and in the bots' providers, goes
// through `publicFetch`: the server is the person's to name, so it must never be an address in Mercbot's own network.
// The key is the credentials themselves (HTTP Basic), made with no request; the server checks them on every one.

/** How long a key made from the credentials is used before it is made again (with no request: they don't run out). */
const KEY_SECONDS = 3600;
/** The most of one answer a server may send: a calendar's or address book's page, never a whole mailbox. */
const ANSWER_BYTES = 8 * 1024 * 1024;
/** The code of an answer cut off past its limit, as cappedFetch fails it, for a caller to say so in its own words. */
export const ANSWER_TOO_BIG = "integrations_answer_too_big";
/** The longest a person's server may take over one answer. */
const ANSWER_SECONDS = 30;
const SERVICE = Object.freeze({
  caldav: Object.freeze({ name: "CalDAV", what: "calendars", home: "calendar home" }),
  carddav: Object.freeze({ name: "CardDAV", what: "address books", home: "address book home" })
});

/**
 * The server's https origin and path, from what the person typed: a bare domain ("fastmail.com") or an address
 * ("https://caldav.icloud.com/"). Plain http is refused: the password would cross the internet as it is.
 * @param {unknown} typed
 */
export function davServer(typed) {
  const text = String(typed ?? "").trim();
  const written = /^[a-z][a-z0-9+.-]*:\/\//iu.test(text) ? text : `https://${text}`;
  let url;
  try {
    url = new URL(written);
  } catch {
    url = null;
  }
  if (!url || url.protocol !== "https:" || !url.hostname || url.username || url.password) {
    throw new ConnectionError(400, "Give the server's address: a domain such as fastmail.com, or an address starting with https://.", {
      code: "integrations_dav_server_invalid"
    });
  }
  return `${url.origin}${url.pathname.replace(/\/*$/u, "/")}`;
}

/**
 * `fetch` for a person's own server (DAV, calendar feeds): https only, so a server's redirect or answer naming a plain
 * http address never gets the password; each request within ANSWER_SECONDS, and sooner when the caller's own signal
 * (a bot's turn's Stop, appWaits.js) ends it, so a server that never answers ends the sync; and every answer's body cut
 * off past `bytes`: reading more fails, in words
 * and coded ANSWER_TOO_BIG with the `most` MB it holds, rather than holding it all.
 * @param {typeof fetch} fetch
 * @param {number} bytes
 */
export function cappedFetch(fetch, bytes = ANSWER_BYTES) {
  return async (url, init = {}) => {
    const address = new URL(typeof url === "string" || url instanceof URL ? url : url.url);
    if (address.protocol !== "https:") {
      throw new ConnectionError(400, `${address.host} named a plain http address, so Mercbot sends it nothing: the server must use https.`, {
        code: "integrations_dav_not_https",
        params: { host: address.host }
      });
    }
    const limit = AbortSignal.timeout(ANSWER_SECONDS * 1000);
    const response = await fetch(url, { ...init, signal: init.signal ? AbortSignal.any([init.signal, limit]) : limit });
    if (!response.body) return response;
    let read = 0;
    const capped = response.body.pipeThrough(new TransformStream({
      transform(chunk, controller) {
        read += chunk.byteLength;
        if (read <= bytes) {
          controller.enqueue(chunk);
          return;
        }
        const most = Math.round(bytes / 1048576);
        controller.error(Object.assign(new Error(`${new URL(String(url)).host} sent more than ${most} MB in one answer`), { code: ANSWER_TOO_BIG, most }));
      }
    }));
    return new Response(capped, { status: response.status, statusText: response.statusText, headers: response.headers });
  };
}

/**
 * A kind of DAV credentials (credentials.js) for `service` ("caldav" or "carddav").
 * @param {{ service: "caldav" | "carddav", fetch?: typeof fetch }} options `fetch`: how the server is reached, public
 *   addresses only (tests: publicFetch(true), for a stand-in on this machine)
 */
export function createDavCredentials({ service, fetch: via = cappedFetch(publicFetch()) }) {
  const words = SERVICE[service];

  function normalize(values) {
    return { ...values, server: davServer(values.server), username: String(values.username).trim() };
  }

  /** The server the credentials are for: who a person is there holds only there. */
  const org = (values) => new URL(davServer(values.server)).host;

  /** The person's calendar or address book home, which the bots' providers read and write in, and nowhere else. */
  const api = (values) => String(values.home || davServer(values.server));

  /** The credentials as an HTTP Basic key, made with no request. */
  async function mint(values) {
    const pair = Buffer.from(`${values.username}:${values.password}`, "utf8").toString("base64");
    return { access: `Basic ${pair}`, expiresAt: new Date(Date.now() + KEY_SECONDS * 1000).toISOString() };
  }

  /**
   * The server found and the credentials taken: answers the account's label and the values to keep, with the home
   * found. A server that turns them down is CREDENTIALS_REFUSED; one that can't be reached or isn't a DAV server says so.
   * @param {{ values: object, access: { token: string, fetch?: typeof fetch } }} checked
   */
  async function check({ values, access }) {
    const headers = { authorization: access.token };
    const fetch = access.fetch || via;
    const host = org(values);
    const account = { serverUrl: davServer(values.server), accountType: service };
    try {
      const rootUrl = await serviceDiscovery({ account, headers, fetch });
      const principalUrl = await fetchPrincipalUrl({ account: { ...account, rootUrl }, headers, fetch });
      const home = await fetchHomeUrl({ account: { ...account, rootUrl, principalUrl }, headers, fetch });
      if (!home) throw new Error(`no ${words.home}`);
      return { label: `${values.username} at ${host}`, values: { ...values, home }, matched: [], unmatched: [], more: false };
    } catch (error) {
      if (["integrations_app_busy", "integrations_dav_not_https"].includes(error?.code)) throw error;
      if (error?.code === "PRIVATE_ADDRESS") {
        throw new ConnectionError(400, `${host} isn't an address on the internet, so Mercbot doesn't connect to it.`, { code: "integrations_dav_not_public", params: { host } });
      }
      if (/Invalid credentials|401/u.test(String(error?.message))) {
        throw new ConnectionError(400, `${host} didn't take that username and password. Use an app password if the service makes them (iCloud and Fastmail do).`, {
          code: CREDENTIALS_REFUSED,
          params: { host }
        });
      }
      throw new ConnectionError(400, `${host} didn't answer as a ${words.name} server for ${words.what}. Check the server's address (your provider's help names it).`, {
        code: "integrations_dav_not_found",
        params: { host }
      });
    }
  }

  return Object.freeze({
    name: words.name,
    // Saving signs in with the typed password, so it's a try (credentials.js takeTry).
    signsIn: true,
    via,
    normalize,
    org,
    api,
    mint,
    check
  });
}
