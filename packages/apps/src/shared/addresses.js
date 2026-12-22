// The addresses an app may open (D-334): a step's `open` and a share's `url`, and what a stored phone number, email
// address or web address taps to wherever a screen shows it. Only addresses that leave the app for something the
// person's own device does (a web page, a call, a mail, a message, a map) are opened; any other kind (javascript:,
// data:, file:, an app's own scheme) is refused, by the save check and again as the step runs and as the browser opens
// it, since a formula works an address out from what is stored. An address field's value (D-334) taps to it on a map:
// OpenStreetMap's search, a web page every device opens.

/** The kinds of address a step may open: a web page, a call, a mail, a text message and a place on a map. */
export const OPEN_SCHEMES = Object.freeze(["https", "http", "tel", "mailto", "sms", "geo"]);

const SCHEME = /^([a-z][a-z0-9+.-]*):(.*)$/isu;
// Control characters (a line break among them) have no place in an address someone taps.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/u;

/** The scheme of `address` ("tel"), in lower case, when it is one a step may open and something follows it; else null. */
function openScheme(address) {
  if (typeof address !== "string" || CONTROL.test(address)) return null;
  const [, scheme, rest] = SCHEME.exec(address.trim()) || [];
  const named = scheme?.toLowerCase();
  if (!named || !OPEN_SCHEMES.includes(named) || !rest?.trim()) return null;
  if (named === "https" || named === "http") {
    try {
      return new URL(address.trim()).hostname ? named : null;
    } catch {
      return null;
    }
  }
  return named;
}

/** Whether a step may open `address`: an https, http, tel, mailto, sms or geo address with something after its scheme. */
export const openable = (address) => openScheme(address) !== null;

/** Whether `address` is a web page's (https or http), as a share's `url` must be. */
export const webAddress = (address) => ["https", "http"].includes(openScheme(address));

const MAP_SEARCH = "https://www.openstreetmap.org/search?query=";

/**
 * What a stored value of a phone, email, web address or address field taps to, or null when it isn't one or doesn't
 * make an address: a phone number's digits (with its +, * and #) after tel:, an email address after mailto:, a web
 * address as it is, only when it is an https or http one, and an address as a map's search for it, its lines joined.
 * @param {string} type the field's type
 * @param {unknown} value what is stored
 * @returns {string | null}
 */
export function valueHref(type, value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const words = value.trim();
  if (type === "phone") {
    const dialled = words.replace(/[^\d+*#]/gu, "");
    return /\d/u.test(dialled) ? `tel:${dialled}` : null;
  }
  if (type === "email") return /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(words) ? `mailto:${words}` : null;
  if (type === "url") return webAddress(words) ? words : null;
  if (type === "address") return `${MAP_SEARCH}${encodeURIComponent(words.split(/\s*\n\s*/u).filter(Boolean).join(", "))}`;
  return null;
}
