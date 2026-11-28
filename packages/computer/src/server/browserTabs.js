import { createRecorder } from "./recorder.js";
import { createSignInChain } from "./signInChain.js";
import { within } from "./wakeLimits.js";

// The tabs of a bot's browser (computerManager.js). Chrome starts with `--restore-last-session`, so it reopens the
// windows and tabs its profile had open (`Default/Sessions`, D-19): each tab with its history, scroll position and site
// storage, and its form fields, though not what a rich editor held. The profile is saved with them on every sleep, and
// they're snapshotted every 30 seconds while it's awake (browserState.js). A wake keeps every one.

/** What an empty tab shows: Chrome's New Tab page, or nothing yet. */
const EMPTY_TAB = /^(about:blank|chrome:\/\/(newtab|new-tab-page)\/?)?$/u;
/** How long a tab has to say whether it's in front. One Chrome hasn't loaded yet doesn't answer, and isn't. */
const FRONT_MS = 2000;
const LOAD = Object.freeze({ waitUntil: "domcontentloaded", timeout: 15000 });
const isWeb = (url) => /^https?:/u.test(url);

/** A cookie as read from Chrome, in the form Chrome takes it back. */
function cookieParam(cookie) {
  const { size, session, expires, ...rest } = cookie;
  return session || !(expires > 0) ? rest : { ...rest, expires };
}

/** 2 for the tab in front in the window that has focus, 1 for one in front in its own window, 0 for one behind another. */
function inFront(page) {
  const asked = page.evaluate(() => (document.hasFocus() ? 2 : document.visibilityState === "visible" ? 1 : 0));
  return within(asked, FRONT_MS, "a tab").catch(() => 0);
}

/**
 * A tab of the bot's browser, from when it's there: it can be recorded while the person teaches, and it's followed for
 * the sign-in chain (D-77).
 */
async function followTab(computer, page) {
  await computer.recorder?.attach(page);
  await computer.chain?.follow(page);
}

/**
 * A tab opened while the computer runs. A popup a page opened ("Sign in with Google") comes to the front, where the
 * bot's next step and fill work, as Stagehand's do, until it closes.
 */
async function tabOpened(computer, page, target) {
  await followTab(computer, page);
  if (!target.opener()) return;
  computer.front = page;
  page.once("close", () => {
    if (computer.front === page) computer.front = computer.page;
  });
}

/**
 * The bot's tabs as its computer wakes, and what follows them: the recorder, the sign-in chain, its saved cookies and
 * the page it was on. Tabs Chrome reopened are all kept, and nothing opens: the bot's tab is the one in front in the
 * window last in focus, Chrome's active tab, which Stagehand's next step takes too. With none to reopen (a first wake,
 * or a profile saved before Chrome kept its tabs) the bot's one tab opens the page it was on, and blank ones close.
 * @param {object} computer The computer waking, its Puppeteer connected (`pptr`).
 * @param {{ cookies: object[], url: string }} saved What browserState.js brought back besides the profile: the cookies
 *   of a snapshot newer than it (a server that stopped without putting the computer away), and the bot's last page.
 * @param {() => number} clock The time sign-in chains count their 10 minutes by (D-77).
 */
export async function wakeTabs(computer, saved, clock) {
  // Stagehand's extension's own pages aren't tabs of the bot's.
  const pages = (await computer.pptr.pages()).filter((page) => !page.url().startsWith("chrome-extension:"));
  const reopened = pages.some((page) => !EMPTY_TAB.test(page.url()));
  if (reopened) {
    const front = await Promise.all(pages.map(inFront));
    computer.page = pages[front.indexOf(Math.max(...front))];
  } else {
    computer.page = pages[0] || (await computer.pptr.newPage());
  }
  computer.front = computer.page;
  computer.recorder = createRecorder();
  computer.chain = createSignInChain({ clock });
  await followTab(computer, computer.page);
  computer.pptr.on("targetcreated", (target) => {
    if (target.type() !== "page") return;
    target.page().then((page) => page && tabOpened(computer, page, target)).catch(() => {});
  });
  const others = pages.filter((page) => page !== computer.page);
  await Promise.all(others.map((page) => (reopened ? followTab(computer, page) : page.close()).catch(() => {})));
  await computer.page.bringToFront();
  computer.cdp = await computer.pptr.target().createCDPSession();
  if (saved.cookies.length) await computer.cdp.send("Storage.setCookies", { cookies: saved.cookies.map(cookieParam) }).catch(() => {});
  if (!reopened) {
    if (isWeb(saved.url)) await computer.page.goto(saved.url, LOAD).catch(() => {});
  } else if (saved.cookies.length) {
    // The reopened pages loaded with the profile's older cookies, before these were set: they load again with them.
    await Promise.all(pages.filter((page) => isWeb(page.url())).map((page) => page.reload(LOAD).catch(() => {})));
  }
}
