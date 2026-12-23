import { existsSync } from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer-core";
import { GateError } from "./validate.js";

// A draft screen as a picture (D-334): the app's own draft page, opened in a headless Chromium at a phone's size and
// drawn as a PNG of the whole page, so whoever builds a screen can see it as a person would. The server opens the page on
// its own loopback address (registerRoutes.js registerScreenPicture), signed in by a one-time ticket (pictureTickets.js),
// and the browser reaches nothing else: every request to another address is refused before it leaves, and no name
// resolves but the loopback's. One picture is drawn at a time on a server, a few more wait their turn, and each has
// PICTURE_MS from its browser's start to its picture; the browser is closed after each, so nothing of one picture is
// left for the next.

/** The browsers a server's packages may have, in order (as the bots' toolbox looks for them). */
const BROWSERS = ["chromium", "chromium-browser", "google-chrome-stable", "google-chrome"];
/** A phone's screen (D-283's 390 px), its height an iPhone's. */
export const PHONE = Object.freeze({ width: 390, height: 844 });
/** How long one picture may take, its browser's start included. */
export const PICTURE_MS = 15_000;
/** The most bytes a picture answers: a longer page is cut to fit. */
export const PICTURE_BYTES = 1_000_000;
/** The time kept for the picture itself once the page has opened: a page still busy then is drawn as it is. */
const SHOT_MS = 3_000;
/** The tallest screen a picture is drawn on (Chromium's own limit on one picture): a longer page is cut there. */
const TALLEST = 16_384;
/** How many pictures may wait while one is drawn; one more is refused as busy. */
const WAITING = 3;
// Every name but the loopback's is unknown to the browser; an address written as numbers is refused by the request
// check below, which sees every request the page makes.
const NO_NAMES = "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1";
// The headless browser has no sandbox of its own on a server (it runs as the server's user, often without the user
// namespaces Chromium's sandbox needs): it opens only this server's own page, and reaches nothing else.
const ARGS = Object.freeze(["--no-sandbox", NO_NAMES, "--disable-background-networking", "--disable-component-update", "--no-first-run"]);

/**
 * The Chromium this server has, from its PATH, or null.
 * @param {{ PATH?: string }} env
 */
export function chromiumOf(env) {
  const dirs = String(env?.PATH || "").split(":").filter(Boolean);
  for (const name of BROWSERS) {
    const found = dirs.map((dir) => path.join(dir, name)).find((candidate) => existsSync(candidate));
    if (found) return found;
  }
  return null;
}

/** Whether a page's request may go: to the page's own address, or data the page holds itself. */
const ownRequest = (origin) => (url) => {
  if (/^(?:data|blob):/u.test(url)) return true;
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
};

/** Waits `ms` for `work`, else refuses: the screen took too long to draw. */
function bounded(work, ms, stop) {
  let timer;
  const late = new Promise((_resolve, reject) => {
    timer = setTimeout(() => {
      stop();
      reject(new GateError(504, "The screen took too long to draw. Try again.", { code: "apps_picture_timeout" }));
    }, ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * The server's pictures of pages.
 * @param {{ env: { PATH?: string } }} settings
 */
export function createScreenPictures({ env }) {
  const executablePath = chromiumOf(env);
  // The picture being drawn, which the next waits for, and how many wait.
  let turn = Promise.resolve();
  let waiting = 0;

  /**
   * The page at `url` drawn at `width`, on a fresh browser that reaches only the page's own address, carrying `cookies`
   * for that address alone.
   */
  async function drawNow({ url, width, cookies }) {
    const origin = new URL(url).origin;
    const allowed = ownRequest(origin);
    let browser = null;
    let stopped = false;
    const stop = () => {
      stopped = true;
      void browser?.close().catch(() => {});
    };
    const deadline = Date.now() + PICTURE_MS;
    const work = (async () => {
      browser = await puppeteer.launch({ executablePath, headless: true, args: [...ARGS] });
      // The picture's time ended while the browser started: stop() and the close below found none yet, so this one
      // closes it.
      if (stopped) {
        await browser.close().catch(() => {});
        throw new Error("stopped");
      }
      const context = await browser.createBrowserContext();
      if (cookies.length) await context.setCookie(...cookies.map((cookie) => ({ ...cookie, domain: new URL(origin).hostname })));
      const page = await context.newPage();
      // A service worker's requests pass no page's check: the page runs without one.
      await page.setBypassServiceWorker(true);
      await page.setRequestInterception(true);
      page.on("request", (request) => {
        if (request.isInterceptResolutionHandled()) return;
        if (allowed(request.url())) void request.continue().catch(() => {});
        else void request.abort("blockedbyclient").catch(() => {});
      });
      // A phone's touch, but not its zoomed-out page: one without a viewport tag is laid out at the width asked for.
      const view = (height) => page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: false, hasTouch: true });
      await view(PHONE.height);
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
      // The page's live news stays open, so the page counts as loaded once at most two requests are left.
      const opened = await page.goto(url, { waitUntil: "networkidle2", timeout: PICTURE_MS });
      if (opened && [401, 403].includes(opened.status())) {
        throw new GateError(503, "The screen's page couldn't be opened for its picture. Try again.", { code: "apps_picture_refused" });
      }
      // An app's page says it is still opening, and a list still reading its rows, by aria-busy (AppOpening.vue,
      // AppList.vue): the picture waits for that to end, within its time, so a look sees the screen, not its bones.
      await page.waitForFunction(() => !document.querySelector("[aria-busy=\"true\"]"), { timeout: Math.max(1, deadline - Date.now() - SHOT_MS) })
        .catch(() => {});
      // The whole page as one screen as tall as it: what is fixed to the screen's bottom (an app's bottom bar) is drawn at
      // the picture's bottom, as a person sees it when they scroll there, never across the middle of a long page.
      const shot = async (height) => {
        await view(height);
        return Buffer.from(await page.screenshot({ type: "png" }));
      };
      const tall = await page.evaluate(() => Math.ceil(document.documentElement.scrollHeight));
      let png = await shot(Math.min(Math.max(PHONE.height, tall), TALLEST));
      // A page too long for one picture is cut, its top kept: the rows that fit, in proportion, with room to spare.
      if (png.length > PICTURE_BYTES) {
        const height = png.readUInt32BE(20);
        png = await shot(Math.max(PHONE.height, Math.floor((height * PICTURE_BYTES * 0.8) / png.length)));
      }
      if (png.length > PICTURE_BYTES) png = await shot(PHONE.height);
      return png;
    })();
    try {
      return await bounded(work, PICTURE_MS, stop);
    } finally {
      await browser?.close().catch(() => {});
    }
  }

  /** Whether this server can draw pictures: it has a Chromium. */
  const available = () => Boolean(executablePath);
  /**
   * The page at `url`, drawn as a PNG `width` pixels wide, once the pictures before it are drawn; refused when this
   * server has no Chromium, or too many are waiting already. `cookies` are the browser's own for the page's address,
   * in Puppeteer's form (a one-off sign-in's, draftPictures.js).
   * @param {{ url: string, width?: number, cookies?: Array<{ name: string, value: string, path?: string,
   *   httpOnly?: boolean, secure?: boolean, sameSite?: "Strict" | "Lax" | "None", expires?: number }> }} ask
   * @returns {Promise<Buffer>}
   */
  function draw({ url, width = PHONE.width, cookies = [] }) {
    if (!executablePath) {
      return Promise.reject(new GateError(503, "This server can't draw screens: it has no Chromium.", { code: "apps_picture_unavailable" }));
    }
    // `waiting` counts the picture being drawn too: WAITING more may wait behind it.
    if (waiting > WAITING) {
      return Promise.reject(new GateError(429, "Other screens are being drawn just now. Try again in a moment.", { code: "apps_picture_busy" }));
    }
    waiting += 1;
    const mine = turn.then(() => drawNow({ url, width, cookies }));
    turn = mine.catch(() => {}).finally(() => {
      waiting -= 1;
    });
    return mine;
  }
  return Object.freeze({
    available,
    draw
  });
}
