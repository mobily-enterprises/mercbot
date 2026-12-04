import { publicFetch } from "@local/account/public-address";
import { cappedFetch } from "./davCredentials.js";
import { ConnectionError } from "./oauth.js";

// A calendar feed (ICS, plan item 12): a link a calendar publishes (Google's secret address in iCal format, Outlook's
// published calendar, iCloud's public calendar, a school's or a club's), read here and never changed. Its link is often
// its only secret, so it's kept sealed as credentials are, and only an https one is taken (webcal: is https). Checked by
// reading it before it's kept: it must be a calendar, and its name labels the account.

const KEY_SECONDS = 3600;

/**
 * A feed's https address, from what the person pasted (webcal: taken as https); plain http and addresses with a
 * password in them are refused.
 * @param {unknown} typed
 */
export function feedLink(typed) {
  const text = String(typed ?? "").trim().replace(/^webcals?:\/\//iu, "https://");
  let url;
  try {
    url = new URL(text);
  } catch {
    url = null;
  }
  if (!url || url.protocol !== "https:" || url.username || url.password) {
    throw new ConnectionError(400, "Paste the calendar's link: it starts with https:// or webcal://.", { code: "integrations_feed_link_invalid" });
  }
  return url.href;
}

/**
 * The calendar feed kind of credentials (credentials.js).
 * @param {{ fetch?: typeof fetch }} [options] `fetch`: public addresses only, answers capped (tests: a stand-in)
 */
export function createIcsCredentials({ fetch: via = cappedFetch(publicFetch()) } = {}) {
  const normalize = (values) => ({ link: feedLink(values.link) });
  const org = (values) => new URL(values.link).host;
  const api = (values) => values.link;

  /** No key to make: the link is the access. */
  async function mint() {
    return { access: "feed", expiresAt: new Date(Date.now() + KEY_SECONDS * 1000).toISOString() };
  }

  /** The feed read once: a calendar, named by its X-WR-CALNAME (else its host). */
  async function check({ values, access }) {
    const host = org(values);
    const unreadable = (words) => new ConnectionError(400, words, { code: "integrations_feed_unreadable", params: { host } });
    let response;
    try {
      response = await (access.fetch || via)(values.link, { headers: { accept: "text/calendar, */*" } });
    } catch (error) {
      if (error?.code === "integrations_app_busy") throw error;
      throw unreadable(error?.code === "PRIVATE_ADDRESS" ? `${host} isn't an address on the internet, so Mercbot doesn't read it.` : `${host} didn't answer: check the link.`);
    }
    if (!response.ok) throw unreadable(`${host} didn't give the calendar (it answered ${response.status}): check the link.`);
    const text = await response.text();
    if (!/BEGIN:VCALENDAR/u.test(text)) {
      throw new ConnectionError(400, `That link doesn't give a calendar: copy the link that ends in .ics, or the one called iCal or ICS.`, { code: "integrations_feed_not_calendar", params: { host } });
    }
    const name = /^X-WR-CALNAME:(.+)$/mu.exec(text)?.[1]?.trim();
    return { label: name || host, matched: [], unmatched: [], more: false };
  }

  return Object.freeze({
    name: "Calendar feed",
    via,
    normalize,
    org,
    api,
    mint,
    check
  });
}
