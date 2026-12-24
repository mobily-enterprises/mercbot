// How an app's sign-in comes back (D-110). On a computer it opens in a window of its own; the page it ends on
// (packages/integrations/src/server/signInPage.js) tells this browser's Mercbot tabs how it went over a BroadcastChannel,
// which reaches them however the provider's pages cut the window off from its opener, and closes itself once a tab
// answers that it has it. On a phone the sign-in takes the tab itself, and the page goes back to Mercbot.

const CHANNEL = "mercbot-sign-in";
// Where a sign-in that took this tab goes back to, read once by the page it ends on (and by /connect when it can't start).
const BACK = "mercbot-sign-in-back";
// Where a sign-in begins (/connect, with its app, home and account), for the page it ends on to offer Try again.
const AGAIN = "mercbot-sign-in-again";

/** Whether a sign-in takes this tab rather than opening a window: on a phone's width (D-38). */
export const signInInThisTab = () => window.matchMedia("(max-width: 599px)").matches;

/**
 * Answers the sign-in windows of this browser that this tab has the result, so one that connected closes itself, and
 * calls `onConnected` for each that did: the shell listens while it's open, and a screen waiting for a sign-in reads the
 * account at once (useSignInWatch.js). Answers how to stop listening.
 * @param {() => void} [onConnected]
 */
export function listenForSignIns(onConnected = () => {}) {
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (event) => {
    if (event.data?.kind !== "finished") return;
    channel.postMessage({ kind: "here" });
    if (event.data.ok) onConnected();
  };
  return () => channel.close();
}

/**
 * Before a sign-in takes this tab: Connect apps on its app, where the person was, to come back to; or, for one started
 * from a bot's connect card, that card's chat, named, so the shell opens it rather than the list's first chat, and an
 * app's page opens its own chat (D-147).
 * @param {string} pluginId
 * @param {string} [chatId] the `?chat=` that opens the connect card's chat on this page: its id in the shell, "1" on an
 *   app's page
 */
export function rememberWayBack(pluginId, chatId = "") {
  const query = chatId ? new URLSearchParams({ chat: chatId }) : new URLSearchParams(window.location.search);
  if (!chatId) query.set("connect", pluginId);
  try {
    window.sessionStorage.setItem(BACK, `${window.location.pathname}?${query}`);
  } catch {
    // Without session storage, the page the sign-in ends on says to close the tab instead.
  }
}

/** On /connect, as a sign-in begins: its own address, for Try again on the page it ends on. */
export function rememberSignInStart() {
  try {
    window.sessionStorage.setItem(AGAIN, `${window.location.pathname}${window.location.search}`);
  } catch {
    // Without session storage, the page the sign-in ends on offers Close instead.
  }
}

/** The way back a sign-in that took this tab left, taken once; "" in a sign-in window of its own. */
export function takeWayBack() {
  try {
    const back = window.sessionStorage.getItem(BACK) || "";
    window.sessionStorage.removeItem(BACK);
    // A path on this site only: never //host, nor /\host, which a browser reads the same way.
    return /^\/(?![/\\])/u.test(back) ? back : "";
  } catch {
    return "";
  }
}

// A sign-in this browser's Mercbot asked for (openSignIn): /connect starts it at once only for that one, so a link to
// /connect someone else sent (another member's account, in a home they share) starts nothing until the person presses
// Continue on a page naming the app and the home. Kept in local storage, which a sign-in's own window shares, for a
// short while, and taken once.
const ASKED = "mercbot-sign-in-asked";
/** How long after a press its sign-in still starts at once. */
const ASKED_LASTS_MS = 2 * 60 * 1000;

const askedKey = ({ plugin = "", home = "", account = "" }) => JSON.stringify([String(plugin), String(home), String(account)]);

/**
 * As the person presses to sign in: the sign-in (`plugin`, `home`, `account`) this browser asked for.
 * @param {{ plugin: string, home: string, account?: string }} signIn
 */
export function rememberSignInAsked(signIn) {
  try {
    window.localStorage.setItem(ASKED, JSON.stringify({ key: askedKey(signIn), at: Date.now() }));
  } catch {
    // Without local storage, /connect asks the person to press Continue.
  }
}

/**
 * On /connect: whether this browser asked for this sign-in a moment ago, taken once.
 * @param {{ plugin?: string, home?: string, account?: string }} signIn
 */
export function takeSignInAsked(signIn) {
  try {
    const asked = JSON.parse(window.localStorage.getItem(ASKED) || "null");
    window.localStorage.removeItem(ASKED);
    const age = Date.now() - Number(asked?.at);
    return asked?.key === askedKey(signIn) && age >= 0 && age < ASKED_LASTS_MS;
  } catch {
    return false;
  }
}
