// What the bot's browser steps do on a page itself, apart from the computer it runs on (computerManager.js): wait for
// it to settle, see what covers it, tell whether a click did anything, click an element directly, and find a login's
// fields and type into them. Its clicks and keys are a person's (D-310): Chrome's own mouse and key events, at a
// person's pace.

import { getDomain, parse } from "tldts";

/**
 * Enough of the page to tell whether a click did anything: its address, a hash of all its HTML (a cart's count going
 * from 1 to 2 changes it though not its length, so a click that worked is never clicked again) and what has focus.
 */
export function fingerprint(page) {
  return page.evaluate(() => {
    const html = document.body?.innerHTML || "";
    let hash = 2166136261;
    for (let at = 0; at < html.length; at += 1) hash = Math.imul(hash ^ html.charCodeAt(at), 16777619);
    return `${location.href}|${html.length}:${(hash >>> 0).toString(36)}|${document.activeElement?.tagName || ""}`;
  }).catch(() => "");
}

/**
 * The element Stagehand picks for a click instruction, clicked as a person clicks it (D-310): scrolled into view, then
 * the mouse at its centre (clickAt). One with no box on the screen is not clicked.
 * @param {object} stagehand
 * @param {import("puppeteer-core").Page} page
 * @param {string} instruction
 */
export async function clickDirectly(stagehand, page, instruction) {
  const xpath = await observedPath(stagehand, instruction);
  if (!xpath) return false;
  const handle = await elementAt(page, xpath);
  if (!handle) return false;
  try {
    await handle.scrollIntoView();
    const box = await handle.boundingBox();
    if (!box || !box.width || !box.height) return false;
    await clickAt(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    return true;
  } finally {
    await handle.dispose();
  }
}

/** The element at `xpath` on the page, as a handle to dispose of, or null. */
const elementAt = async (page, xpath) => (await page.evaluateHandle((path) =>
  document.evaluate(path, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue, xpath)).asElement();

// How a person's click goes (D-310): the mouse moves to the point in a few steps, then is pressed there for a moment.
const MOVE_STEPS = 8;
const PRESS_MS = 60;

/**
 * A click at `point` as a person's mouse makes it: Chrome's own mouse events (CDP Input.dispatchMouseEvent, trusted
 * events, as a person's are), the pointer moved there first and pressed for a moment, never a script's element.click().
 * @param {import("puppeteer-core").Page} page
 * @param {{ x: number, y: number }} point
 */
async function clickAt(page, { x, y }) {
  await page.mouse.move(x, y, { steps: MOVE_STEPS });
  await page.mouse.click(x, y, { delay: PRESS_MS });
}

// A person's pause between two keys (D-310): 40 to 120 ms, each one picked afresh.
const KEY_PAUSE = Object.freeze({ least: 40, most: 120 });
const keyPause = () => KEY_PAUSE.least + Math.floor(Math.random() * (KEY_PAUSE.most - KEY_PAUSE.least + 1));

/**
 * `text` typed a key at a time by `type`, with a person's pause after each key (KEY_PAUSE). A character no key on the
 * keyboard makes (an accented letter, an emoji) Puppeteer's keyboard sends as typed text (Input.insertText) instead.
 * @param {(key: string) => Promise<unknown>} type
 * @param {string} text
 */
async function typeKeys(type, text) {
  for (const key of text) {
    await type(key);
    await new Promise((resolve) => setTimeout(resolve, keyPause()));
  }
}

/**
 * A page counts as ready once it has loaded and its network has been quiet for half a second:
 * a click made before a site's scripts are running is silently lost. Slow or
 * chatty pages carry on after a few seconds.
 */
export async function settled(page) {
  await page.waitForFunction(() => document.readyState === "complete", { timeout: 15000 }).catch(() => {});
  await page.waitForNetworkIdle({ idleTime: 500, timeout: 5000 }).catch(() => {});
}

/**
 * How long opening a page to read it may take. A heavy site (Facebook) can be read long before it loads, and may never
 * reach its load event or go quiet, so a page is read once it's usable: the site has `answer` to start sending it; it's
 * open at its DOMContentLoaded, or earlier once a new document's text has stayed the same for `steady` (one whose
 * scripts hold up the rest); then it has up to `settle` to finish loading, or to stop changing. Reading it, and its
 * screenshot, each have their own limit. So a page comes back well inside the bot's two minutes for a step, and the
 * computer's queue never waits behind one that hangs.
 */
export const OPEN_LIMITS = Object.freeze({ answer: 20000, steady: 1000, settle: 8000, read: 15000, screenshot: 10000 });
const LOOK_MS = 2000;

/**
 * `work`, or `message`'s error once `ms` have passed. The work itself may still finish later: nothing waits for it.
 * @template T
 * @param {Promise<T>} work
 * @param {number} ms
 * @param {string} message
 * @returns {Promise<T>}
 */
export function bounded(work, ms, message) {
  let timer = null;
  work.catch(() => {});
  const limit = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), Math.max(0, ms));
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

/** Which document the page shows (each has its own time origin), or null when it doesn't answer. */
const documentOf = (page) => bounded(page.evaluate(() => performance.timeOrigin), LOOK_MS, "").catch(() => null);

/**
 * Whether the page's text stayed the same for `OPEN_LIMITS.steady` before `until`: its document's, other than
 * `besides` (the one shown before an address was opened), and only once it has text or has been parsed.
 */
async function steadyText(page, { until, besides = null, stopped }) {
  let size = null;
  let since = 0;
  while (Date.now() < until && !stopped()) {
    const seen = await bounded(page.evaluate(() => ({
      origin: performance.timeOrigin,
      size: document.body?.innerText.length ?? 0,
      parsed: document.readyState !== "loading"
    })), LOOK_MS, "").catch(() => null);
    const counts = seen && seen.origin !== besides && (seen.parsed || seen.size > 0);
    if (!counts || seen.size !== size) {
      size = counts ? seen.size : null;
      since = Date.now();
    } else if (Date.now() - since >= OPEN_LIMITS.steady) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

/**
 * A page that's open, given up to `OPEN_LIMITS.settle` to finish: loaded with its network quiet for half a second, or
 * with its text no longer changing, whichever comes first, as a site that keeps loading never does the first.
 * @param {import("puppeteer-core").Page} page
 */
export async function readable(page) {
  const until = Date.now() + OPEN_LIMITS.settle;
  const stop = new AbortController();
  const loaded = page.waitForFunction(() => document.readyState === "complete", { timeout: OPEN_LIMITS.settle, signal: stop.signal })
    .then(() => page.waitForNetworkIdle({ idleTime: 500, timeout: Math.max(1, until - Date.now()), signal: stop.signal }));
  const steady = steadyText(page, { until, stopped: () => stop.signal.aborted }).then((still) => {
    if (!still) throw new Error("The page kept changing.");
  });
  await Promise.any([loaded, steady]).catch(() => {});
  stop.abort();
}

/**
 * Opens `url` in `page` and answers once it's usable (OPEN_LIMITS): never waiting for a load event a heavy site may never
 * fire. A site that sends nothing within the limit, or that fails (refused, not found), is an error that says so.
 * @param {import("puppeteer-core").Page} page
 * @param {string} url
 */
export async function openOn(page, url) {
  const besides = await documentOf(page);
  const stop = new AbortController();
  const navigation = page.goto(url, { waitUntil: "domcontentloaded", timeout: OPEN_LIMITS.answer, signal: stop.signal });
  navigation.catch(() => {});
  // A page whose scripts hold up its DOMContentLoaded is read once its text stops changing.
  const partial = steadyText(page, { until: Date.now() + OPEN_LIMITS.answer, besides, stopped: () => stop.signal.aborted })
    .then((steady) => (steady ? "partial" : navigation.then(() => "parsed")));
  try {
    if ((await Promise.race([navigation.then(() => "parsed"), partial])) === "parsed") await readable(page);
  } catch (error) {
    if (error?.name === "TimeoutError") throw new Error(`The site didn't answer within ${OPEN_LIMITS.answer / 1000} seconds.`);
    throw error;
  } finally {
    stop.abort();
  }
}

/**
 * What's actually in front of the page: a dialog or overlay covering the middle of the screen,
 * such as a cookie banner. The page's text still holds what's behind it, so the bot is told,
 * with the cover's own words, or the address of a frame it can't read.
 */
export async function covering(page) {
  return page.evaluate(() => {
    const { innerWidth: width, innerHeight: height } = window;
    const points = [[0.5, 0.5], [0.5, 0.3], [0.5, 0.7], [0.3, 0.5], [0.7, 0.5]];
    for (const [x, y] of points) {
      let element = document.elementFromPoint(width * x, height * y);
      while (element && element !== document.body && element !== document.documentElement) {
        const style = getComputedStyle(element);
        const box = element.getBoundingClientRect();
        const dialog = element.matches("dialog[open], [role=dialog], [role=alertdialog], [aria-modal=true]");
        const overlay = (style.position === "fixed" || style.position === "sticky") && box.width * box.height >= width * height * 0.25;
        if (dialog || overlay) {
          if (element.tagName === "IFRAME") return `a frame from ${new URL(element.src, location.href).hostname}`;
          const frame = element.querySelector("iframe");
          const text = (element.innerText || "").replace(/\s+/gu, " ").trim();
          if (text) return text.slice(0, 600);
          return frame ? `a frame from ${new URL(frame.src || location.href, location.href).hostname}` : "something without text";
        }
        element = element.parentElement;
      }
    }
    return "";
  }).catch(() => "");
}

/**
 * What a page shows of a sign-in, so a login typed into it is said to have signed in only once the site accepted it
 * (bug 60): `password`, a password field shown; `code`, a field shown for a one-time code; `refused`, a sign-in error
 * shown (a field the site marked invalid, or an alert saying it's wrong). Null when the page couldn't be read.
 * @param {import("puppeteer-core").Page} page
 * @returns {Promise<{ password: boolean, code: boolean, refused: boolean } | null>}
 */
export function loginShown(page) {
  return bounded(page.evaluate(() => {
    const shown = (element) => {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none";
    };
    const inputs = [...document.querySelectorAll("input")].filter(shown);
    const wrong = /\b(incorrect|invalid|wrong|not recogni[sz]ed|(?:didn'?t|doesn'?t|does not|did not) match|couldn'?t sign|unable to (?:sign|log)|try again)\b/iu;
    const alerts = [...document.querySelectorAll("[role=alert], [aria-live=assertive]")].filter(shown);
    return {
      password: inputs.some((element) => element.type === "password"),
      code: inputs.some((element) => element.autocomplete === "one-time-code"),
      refused: inputs.some((element) => element.getAttribute("aria-invalid") === "true") ||
        alerts.some((element) => wrong.test(element.innerText || ""))
    };
  }), LOOK_MS, "").catch(() => null);
}

/** How much of a page's text one read answers. */
const PAGE_TEXT = 8000;

/**
 * What the bot reads of a page: its address, title and text, what covers it, what it shows of a sign-in (loginShown), and
 * the HTTP status its document answered with (Navigation Timing's, after any redirects: a missing page's 404, a
 * redirected page's own 200), null when the browser doesn't say.
 */
export async function readPage(page, from = 0) {
  const title = await page.title();
  const { text, status } = await page.evaluate(() => ({
    text: document.body?.innerText || "",
    status: performance.getEntriesByType("navigation")[0]?.responseStatus || null
  }));
  // A long page is read a part at a time: `from` is where this part starts, and `length` the whole text's, so the bot
  // knows there's more and where to read on.
  const start = Math.max(0, Math.min(Number(from) || 0, text.length));
  const part = text.slice(start, start + PAGE_TEXT);
  const about = { covering: await covering(page), login: await loginShown(page) };
  return { url: page.url(), title, text: part, from: start, length: text.length, status, ...about };
}

/** A page address's host without "www.", or "" for one that isn't an address. */
export function hostOf(url) {
  try {
    return new URL(String(url)).hostname.replace(/^www\./u, "");
  } catch {
    return "";
  }
}

/** A site as a login names it: "https://www.Example.com/login" gives example.com. */
export const siteName = (site) => String(site).trim().toLowerCase().replace(/^https?:\/\//u, "").replace(/^www\./u, "").split(/[/?#]/u)[0];

/**
 * The domain a site is registered as, by the Public Suffix List with its private suffixes, or null for one that is
 * only a suffix ("com", "github.io").
 */
const registered = (site) => getDomain(String(site).replace(/^\.+|\.$/gu, ""), { allowPrivateDomains: true }) || null;

/**
 * Whether the page is on the site (siteName), as the vault matches a login to a site (vaultLogins.js): the same host,
 * or the same host and port for a site named with its port (a router's "192.168.1.1:8080", as the vault keeps it), or
 * a host registered as the same domain. A bare suffix is no site, and a page with no host (about:blank) is on none;
 * any page is, for no site.
 * @param {import("puppeteer-core").Page} page
 * @param {string} wanted
 */
export function isOnSite(page, wanted) {
  if (!wanted) return true;
  const host = hostOf(page.url());
  if (!host) return false;
  const site = registered(wanted);
  return host === wanted || hostAndPortOf(page.url()) === wanted || (Boolean(site) && site === registered(host));
}

/**
 * Whether a page is a public site's plain http page, where a login typed in crosses the internet readable (2026-12-06):
 * its host is a domain registered under a public suffix (the Public Suffix List's, private ones included). An address
 * (192.168.1.1), a single name (router, localhost) or a name under no public suffix (nas.local, intranet.lan) is a
 * router's, a NAS's or an intranet's, which has no https of its own, so its http page isn't one.
 * @param {import("puppeteer-core").Page} page
 */
export function isPlainHttpOfPublicSite(page) {
  let address;
  try {
    address = new URL(page.url());
  } catch {
    return false;
  }
  if (address.protocol !== "http:") return false;
  const host = parse(address.hostname, { allowPrivateDomains: true });
  return !host.isIp && Boolean(host.domain) && Boolean(host.isIcann || host.isPrivate);
}

/** A page address's host with its port, when it names one, without "www.". */
function hostAndPortOf(url) {
  try {
    return new URL(String(url)).host.replace(/^www\./u, "");
  } catch {
    return "";
  }
}

/**
 * A login's fields on the page, as handles: the shown password field, the username field before it, and a field for a
 * one-time code. Dispose of them when done.
 * @param {import("puppeteer-core").Page} page
 */
export function loginFields(page) {
  return page.evaluateHandle(() => {
    const shown = (element) => {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none" && !element.disabled;
    };
    const inputs = [...document.querySelectorAll("input")].filter(shown);
    const password = inputs.find((element) => element.type === "password") || null;
    const texty = (element) => ["text", "email", "tel"].includes(element.type);
    const username = password
      ? inputs.find((element) => element.autocomplete === "username") ||
        inputs.slice(0, inputs.indexOf(password)).filter(texty).at(-1) || null
      : null;
    const code = inputs.find((element) => element.autocomplete === "one-time-code") ||
      inputs.find((element) => ["text", "tel", "number"].includes(element.type)) || null;
    return { username, password, code };
  });
}

/**
 * Values typed into a login's fields (loginFields) as a person would, a key at a time at a person's pace (typeKeys,
 * D-310), each checked to have stuck; returns the names
 * of the fields filled. An empty value or a missing field is skipped.
 * @param {import("puppeteer-core").JSHandle} fields
 * @param {[string, string][]} values Field name and value pairs.
 */
export async function typeValues(fields, values) {
  const filled = [];
  for (const [name, value] of values) {
    if (!value) continue;
    const element = (await fields.getProperty(name)).asElement();
    if (!element) continue;
    await element.click({ clickCount: 3 });
    await element.press("Backspace");
    await typeKeys((key) => element.type(key), String(value));
    // Some pages lose typed text (autofill, re-renders): the value is checked, and set directly
    // with the events a person's typing would fire if it didn't stick.
    const kept = await element.evaluate((input, wanted) => input.value === wanted, String(value));
    if (!kept) {
      await element.evaluate((input, wanted) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, wanted);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }, String(value));
    }
    filled.push(name);
  }
  return filled;
}

/**
 * The longest text typed a key at a time (D-310): about 25 seconds at a person's pace, well inside a step's time. A
 * longer one (D-187 takes up to 5000 characters, minutes of typing) goes in a line at a time as typed text, as a paste
 * would.
 */
export const KEYED_MAX = 300;
// The most of a box's text a typing step answers: its end, where the text went.
const SHOWN_MAX = 2000;

/**
 * Text typed exactly into a field on the page (D-187), never through Stagehand's AI, which retypes what it's given: the
 * field Stagehand finds for `field` is clicked with the mouse as a person would (clickAt), so the page's own editor has
 * the cursor (a plain box, or a rich one like a social site's composer). What's in it is cleared first with `replace`,
 * else the text goes at its end. Each line is typed a key at a time at a person's pace (typeKeys, D-310), or, for a text
 * longer than KEYED_MAX, goes in as typed text, and the lines are joined with Shift+Enter, a new line in every editor and
 * never a chat box's Send. Answers whether the field then holds the text, and the end of what it holds.
 * @param {{ observe: (instruction: string) => Promise<{ data?: Array<{ selector?: string }> }> }} stagehand
 * @param {import("puppeteer-core").Page} page
 * @param {string} field the field, in plain words ("the post's text box")
 * @param {string} text
 * @param {{ replace?: boolean }} [options]
 */
export async function typeInto(stagehand, page, field, text, { replace = false } = {}) {
  const found = await observedPath(stagehand, field);
  const point = found && await page.evaluate((path) => {
    const element = document.evaluate(path, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
    if (!element) return null;
    element.scrollIntoView({ block: "center" });
    const box = element.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + Math.min(box.height / 2, 12) };
  }, found);
  if (!point) return { success: false, message: `There's no ${field} on the page to type into. Nothing was typed.` };
  await clickAt(page, point);
  if ((await page.evaluate(editedText)) === undefined) {
    return { success: false, message: `Clicking ${field} didn't put the cursor in a box you can type in. Nothing was typed.` };
  }
  await page.keyboard.down("Control");
  await page.keyboard.press(replace ? "KeyA" : "End");
  await page.keyboard.up("Control");
  if (replace) await page.keyboard.press("Backspace");
  const keyed = text.length <= KEYED_MAX;
  // A carriage return alone breaks the line too: typed as a key it would be Enter, a chat box's Send.
  for (const [index, line] of text.split(/\r\n|\r|\n/u).entries()) {
    if (index) {
      await page.keyboard.down("Shift");
      await page.keyboard.press("Enter");
      await page.keyboard.up("Shift");
    }
    if (!line) continue;
    if (keyed) await typeKeys((key) => page.keyboard.type(key), line);
    else await page.keyboard.sendCharacter(line);
  }
  const holds = await page.evaluate(editedText);
  // A box inside a frame of another site can't be read back: what it holds is on the screenshot.
  if (holds === null) return { success: true, message: "Typed. The box is in a frame its text can't be read from: check the screenshot." };
  const flat = (value) => String(value).replace(/\s+/gu, " ").trim();
  const success = flat(holds).includes(flat(text));
  return {
    success,
    message: success ? "Typed exactly as given." : "The box doesn't hold the text as given: see what it holds.",
    field: holds.length > SHOWN_MAX ? `…${holds.slice(-SHOWN_MAX)}` : holds
  };
}

/** The XPath of the element Stagehand finds for `field`, in plain words, or null. */
async function observedPath(stagehand, field) {
  const observed = await stagehand.observe(field);
  const found = observed?.data?.find((entry) => entry.selector) || null;
  return found ? found.selector.replace(/^xpath=/u, "") : null;
}

// The computer's files the browser may upload, as its sandbox shows them (desktopSandbox.js): never its profile.
const UPLOADABLE = /^\/files\/(chat|bot|shared|db)\/(?!.*(^|\/)\.\.(\/|$))[^\0]+$/u;

/** How long a click on a button or area has to open the file picker. */
const PICKER_MS = 5000;

/** Whether `file` is one of the computer's files a page may be given (its /files path), never anything else of it. */
const uploadable = (file) => UPLOADABLE.test(String(file));

/**
 * A file of the computer's given to the page (D-187), as a person choosing it in the file picker would: the element
 * Stagehand finds for `field` is a file field, given the file at once, or a button or area that opens the picker when
 * clicked, which is answered with the file. `local` is where the file is for the browser (the sandbox's own /files path).
 * Answers whether the page was given it; whether the page took it (a preview, a name) is on its screenshot.
 * @param {{ observe: (instruction: string) => Promise<{ data?: Array<{ selector?: string }> }> }} stagehand
 * @param {import("puppeteer-core").Page} page
 * @param {string} field
 * @param {string} file its /files path
 * @param {string} local
 */
export async function attachFile(stagehand, page, field, file, local) {
  if (!uploadable(file)) return { success: false, message: "Only one of your files (/files/…) can be uploaded. Nothing was uploaded." };
  const name = file.split("/").pop();
  const found = await observedPath(stagehand, field);
  const handle = found && (await elementAt(page, found));
  if (!handle) return { success: false, message: `There's no ${field} on the page to upload with. Nothing was uploaded.` };
  try {
    if (await handle.evaluate((element) => element.tagName === "INPUT" && element.type === "file")) {
      await handle.uploadFile(local);
    } else {
      // A click that opens no picker within PICKER_MS opens none. The wait for it ends with this step, a failed click
      // too, so a picker opened later is never answered with this file.
      const waited = new AbortController();
      const timer = setTimeout(() => waited.abort(), PICKER_MS);
      const [chooser] = await Promise.all([page.waitForFileChooser({ timeout: 0, signal: waited.signal }), handle.click()])
        .catch(() => [null])
        .finally(() => {
          clearTimeout(timer);
          waited.abort();
        });
      if (!chooser) return { success: false, message: `Clicking ${field} didn't open a file picker. Nothing was uploaded.` };
      await chooser.accept([local]);
    }
  } finally {
    await handle.dispose();
  }
  return { success: true, message: `Gave the page ${name}. Look at the page to see that it took it before going on.` };
}

/** In the page: the text of the box with the cursor; null for one in a frame; undefined when no box has it. */
function editedText() {
  let element = document.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  if (!element || element === document.body) return undefined;
  if (element.tagName === "IFRAME") return null;
  if (element.isContentEditable) return element.innerText;
  const unwritten = ["checkbox", "radio", "button", "submit", "reset", "file", "range", "color", "image", "hidden"];
  if (element.tagName === "TEXTAREA" || (element.tagName === "INPUT" && !unwritten.includes(element.type))) return element.value;
  return undefined;
}
