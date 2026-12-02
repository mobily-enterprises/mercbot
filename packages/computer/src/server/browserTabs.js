import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { createRecorder } from "./recorder.js";
import { createSignInChain } from "./signInChain.js";
import { within } from "./wakeLimits.js";

// The tabs of a bot's browser (computerManager.js). Chrome starts with `--restore-last-session`, so it reopens the
// windows and tabs its profile had open (`Default/Sessions`, D-19): each tab with its history, scroll position and site
// storage, and its form fields, though not what a rich editor held. The profile is saved with them on every sleep, and
// they're snapshotted every 30 seconds while it's awake (browserState.js). A wake keeps every one, and the bot's tab is
// the one it was on (D-182): Chrome gives a tab it reopens no lasting name, so the bot's is known by its last pages.

/** What an empty tab shows: Chrome's New Tab page, or nothing yet. */
const EMPTY_TAB = /^(about:blank|chrome:\/\/(newtab|new-tab-page)\/?)?$/u;
/** How long a tab has to say whether it's in front. One Chrome hasn't loaded yet doesn't answer, and isn't. */
const FRONT_MS = 2000;
/** How long Chrome has to give a tab's pages, which it holds itself, the tab's page not asked. */
const PAGES_MS = 5000;
/** The bot's tab's last pages kept: Chrome keeps six before the one a tab is on as it reopens it (D-182). */
const TAB_PAGES = 6;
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

/** A tab's last pages, oldest first, ending with the one it's on (`TAB_PAGES` at most); null if they can't be read. */
async function lastPages(page) {
  try {
    const session = await page.createCDPSession();
    try {
      const history = session.send("Page.getNavigationHistory");
      const { currentIndex, entries } = await within(history, PAGES_MS, "a tab's pages");
      return entries.slice(Math.max(0, currentIndex + 1 - TAB_PAGES), currentIndex + 1).map((entry) => entry.url);
    } finally {
      await session.detach();
    }
  } catch {
    return null;
  }
}

/** How many of `recorded`'s pages, counted back from the last, `pages` ends with too. */
function sameLast(recorded, pages) {
  let same = 0;
  while (same < Math.min(recorded.length, pages.length) && recorded.at(-1 - same) === pages.at(-1 - same)) same += 1;
  return same;
}

/**
 * Of the tabs Chrome reopened, the bot's (D-182): the one whose last pages are most like those recorded as its computer
 * was put away (`botTab`), on the page the bot was on at least; null with no record (a profile saved before 30 Nov) or
 * no such tab. Chrome may keep fewer of a tab's pages than were recorded, so they're matched from the last.
 */
async function recordedTab(pages, botTab) {
  if (!botTab?.length) return null;
  const same = (await Promise.all(pages.map(lastPages))).map((history) => (history ? sameLast(botTab, history) : 0));
  const most = Math.max(...same);
  return most > 0 ? pages[same.indexOf(most)] : null;
}

/** The tab in front in the window last in focus, Chrome's active tab. */
async function frontTab(pages) {
  const front = await Promise.all(pages.map(inFront));
  return pages[front.indexOf(Math.max(...front))];
}

/** The bot's own tab, brought to the front for its next step. */
export async function toBotTab(computer) {
  await computer.page.bringToFront();
  computer.front = computer.page;
}

/** The browser's tabs, the bot's among them, in Chrome's order: its extension's own pages aren't tabs. */
export const tabPages = async (computer) => (await computer.pptr.pages()).filter((page) => !page.url().startsWith("chrome-extension:"));

/**
 * A tab becomes the bot's (its first at a wake, one it opened or switched to, D-186): its address is the computer's, kept
 * as it moves on, as the computer's status and its saved browser have it (`changed` tells it). Each tab is watched
 * once; one that isn't the bot's any more says nothing.
 */
export function watchBotTab(computer, page, changed) {
  const told = () => changed(computer.computerId, { state: computer.state, url: computer.url, error: computer.error });
  computer.page = page;
  computer.front = page;
  computer.url = page.url();
  if (computer.state === "awake") told();
  if (computer.watched?.has(page)) return;
  (computer.watched ??= new WeakSet()).add(page);
  page.on("framenavigated", (frame) => {
    if (computer.page !== page || frame !== page.mainFrame()) return;
    computer.url = frame.url();
    told();
  });
}

/**
 * The bot's tab, still open: one the person closed is replaced by the first tab open, or a new one when none is (D-186),
 * so the bot's next step never works on a tab that's gone. Chrome is asked something first: it answers once it has told
 * this connection of every tab closed before, so one the person closed a moment ago (in the live view, or through a
 * connection of their own) is never taken as still open.
 */
export async function liveBotTab(computer, changed) {
  await computer.pptr.version();
  const pages = await tabPages(computer);
  if (computer.page && !computer.page.isClosed() && pages.includes(computer.page)) return;
  watchBotTab(computer, pages[0] || (await computer.pptr.newPage()), changed);
}

/**
 * The bot's tabs (D-186): `list` them; `switch` to one by its number in the list, which becomes the bot's tab
 * (`useTab`) and is read (`read`); `close` one, never the last, the bot's moving to the first left when it's the one
 * closed. Each answers the list as it is afterwards, so what the bot says of its tabs is what's open.
 * @param {object} computer the computer, awake
 * @param {{ action?: "list" | "switch" | "close", tab?: number }} request
 * @param {{ useTab: (page: object) => Promise<void>, read: (page: object) => Promise<object>, changed: Function }} steps
 */
export async function actOnTabs(computer, { action = "list", tab, from = 0 } = {}, { useTab, read, changed }) {
  await liveBotTab(computer, changed);
  if (action === "list") return { tabs: await listTabs(computer) };
  if (action !== "switch" && action !== "close") {
    throw new AppError(400, "A tab is listed, switched to or closed.", { code: "computer_tab_action_unknown" });
  }
  const pages = await tabPages(computer);
  const page = Number.isInteger(Number(tab)) ? pages[Number(tab) - 1] : null;
  if (!page) throw new AppError(400, `There's no tab ${tab}: the browser has ${pages.length} open.`, { code: "computer_tab_unknown" });
  if (action === "switch") {
    await useTab(page);
    return read(page, from);
  }
  if (pages.length === 1) throw new AppError(409, "That's the only tab open: it stays.", { code: "computer_tab_last" });
  await page.close();
  if (computer.page === page) await useTab(pages.find((other) => other !== page));
  return { tabs: await listTabs(computer) };
}

/**
 * An address opened in a tab of its own, which becomes the bot's: the tabs open stay as they are (D-186). A tab on that
 * very address already is switched to rather than opened twice (`alreadyOpen`).
 * @param {{ useTab: Function, read: Function, open: (page: object, url: string) => Promise<object> }} steps `open` opens
 *   the address and reads the page.
 */
export async function openInNewTab(computer, target, { useTab, read, open }) {
  const already = (await tabPages(computer)).find((page) => page.url() === target);
  const page = already || (await computer.pptr.newPage());
  await useTab(page);
  return already ? { ...(await read(page)), alreadyOpen: true } : open(page, target);
}

/** A tab's title, or "" when it can't say in time (one still loading). */
function titleOf(page) {
  return within(page.title(), FRONT_MS, "a tab's title").catch(() => "");
}

/**
 * The browser's tabs as the bot is told them (D-186), numbered from 1 in Chrome's order, each with its title and address
 * and whether it's the bot's own tab (`current`), the one its steps work on. Its extension's own pages aren't tabs.
 * @returns {Promise<Array<{ tab: number, title: string, url: string, current: boolean }>>}
 */
export async function listTabs(computer) {
  const pages = await tabPages(computer);
  const titles = await Promise.all(pages.map(titleOf));
  return pages.map((page, index) => ({ tab: index + 1, title: titles[index], url: page.url(), current: page === computer.page }));
}

/**
 * Which tab is the bot's, by its last pages (D-182), kept with its computer's saved browser as it's put away and in its
 * 30-second snapshot, so a wake takes it as the bot's again; one that can't be read keeps the last record.
 */
export async function readBotTab(computer) {
  if (!computer.page || computer.page.isClosed()) return;
  computer.kept.botTab = (await lastPages(computer.page)) ?? computer.kept.botTab;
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
 * the page it was on. Tabs Chrome reopened are all kept, and nothing opens: the bot's tab is the one it was on
 * (`recordedTab`), or, with no record of it, the one in front in the window last in focus, Chrome's active tab. It's
 * brought to the front, where Stagehand's next step is too. With none to reopen (a first wake, or a profile saved
 * before Chrome kept its tabs) the bot's one tab is a new one that opens the page it was on, and the empty ones close.
 * @param {object} computer The computer waking, its Puppeteer connected (`pptr`).
 * @param {{ cookies: object[], url: string, botTab?: string[] | null }} saved What browserState.js brought back besides
 *   the profile: the cookies of a snapshot newer than it (a server that stopped without putting the computer away), the
 *   bot's last page, and its tab's last pages (D-182).
 * @param {() => number} clock The time sign-in chains count their 10 minutes by (D-77).
 */
export async function wakeTabs(computer, saved, clock) {
  // Stagehand's extension's own pages aren't tabs of the bot's.
  const pages = (await computer.pptr.pages()).filter((page) => !page.url().startsWith("chrome-extension:"));
  const reopened = pages.some((page) => !EMPTY_TAB.test(page.url()));
  if (reopened) {
    computer.page = (await recordedTab(pages, saved.botTab)) ?? (await frontTab(pages));
  } else {
    // A new blank tab, never Chrome's New Tab page, which closes with the other empty ones: that page's own requests (its
    // tiles' icons) are cut off unreported when it's left, so Puppeteer counted them in flight for as long as the tab
    // lived, and each step's wait for a quiet network (webPage.js settled) ran to its 5-second cap.
    computer.page = await computer.pptr.newPage();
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
