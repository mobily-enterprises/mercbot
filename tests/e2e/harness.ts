import { join } from "node:path";
import knexLib from "knex";
import type { Knex } from "knex";
import { expect, test as base, type Browser, type BrowserContext, type Locator, type Page, type Request as PageRequest, type Route, type TestInfo } from "@playwright/test";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { newHome as homeOfItsOwn, newPeople } from "../support/homes.mjs";
import { settledScreen, stillAnimatingFindings } from "./readable";

/** The header a test puts on an answer it makes up itself (route.fulfill), so the API guard leaves it alone. */
export const MADE_UP = "x-e2e-made-up";

/** Whether this run keeps pictures (SHOTS_DIR set). */
export const keepsShots = () => Boolean(String(process.env.SHOTS_DIR || "").trim());

/**
 * A picture of the page for a person to look at, kept only when the run asks for them (SHOTS_DIR set, e.g. a UI pass):
 * no test checks them, and taking them cost about 47 s a whole run. A test that checks a picture takes its own.
 */
export async function keepShot(target: { screenshot: (options: Record<string, unknown>) => Promise<unknown> }, path: string, options: Record<string, unknown> = {}) {
  if (!keepsShots()) return;
  await target.screenshot({ path, ...options });
}

/** Where a screenshot goes: SHOTS_DIR when a run collects them, else the test's own output folder. */
export const shotPath = (info: TestInfo, name: string) => (process.env.SHOTS_DIR ? join(process.env.SHOTS_DIR, name) : info.outputPath(name));

/**
 * Light and dark, each once the page's theme shows it, then light at a phone's width (390 by 844) once `atPhone` has shown
 * the screen there, where shotPath puts them. A run that keeps no pictures switches no scheme (2.5 s a call, test pass
 * 2026-12-12), and goes to a phone's width only for `atPhone`, whose checks it keeps; it leaves the page as one that
 * does: light, reduced motion, at its own size.
 */
export async function shots(page: Page, testInfo: TestInfo, name: string, atPhone?: () => Promise<unknown>) {
  await lightAndDarkShots(page, testInfo, name);
  if (!keepsShots() && !atPhone) return;
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await atPhone?.();
  await keepShot(page, shotPath(testInfo, `${name}-phone.png`), { animations: "disabled" });
  if (size) await page.setViewportSize(size);
}

/**
 * Light and dark, each once the page's theme shows it, where shotPath puts them; no phone. A run that keeps no pictures
 * switches no scheme (0.8 s a call, test pass 2026-12-12), and leaves the page as one that does: light, reduced motion.
 */
export async function lightAndDarkShots(page: Page, testInfo: TestInfo, name: string) {
  if (!keepsShots()) {
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    return;
  }
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await expect(page.locator(".v-application")).toHaveClass(new RegExp(`\\bv-theme--(workspace-)?${scheme}\\b`, "u"));
    await keepShot(page, shotPath(testInfo, `${name}-${scheme}.png`), { animations: "disabled" });
  }
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
}

/**
 * Add bots, light, dark (transitions off), then light at phone width, 390 by 844, once the dialog fills the screen
 * there, and `atPhone` after that picture. A run that keeps no pictures switches no scheme, as `shots` doesn't, and
 * still goes to a phone's width for the dialog's check there and `atPhone`'s; it leaves the page as one that does:
 * light, reduced motion, at its own size.
 */
export async function addBotsShots(page: Page, testInfo: TestInfo, name: string, atPhone?: () => Promise<unknown>) {
  if (keepsShots()) {
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await keepShot(page, testInfo.outputPath(`${name}-${scheme}.png`));
    }
  }
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".mb-ctemp--phone")).toBeVisible();
  await keepShot(page, testInfo.outputPath(`${name}-phone.png`));
  await atPhone?.();
  if (size) await page.setViewportSize(size);
}

/** What Add N bots says once they're added: each by name, and where they are (useNewBot.js). */
export function addedNote(body: { bots: Array<{ id: string, name: string }>, added: string[] }) {
  const names = body.added.map((id) => body.bots.find((bot) => String(bot.id) === String(id))?.name);
  const list = names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return `Added ${list}. ${names.length === 1 ? "It's" : "They're"} under Bots in the sidebar.`;
}

/** Leaves every app Add bots' suggestion or team screen offers to set up unticked (its apps already read). */
export async function noApps(dialog: Locator) {
  for (const box of await dialog.getByRole("checkbox", { name: /^Also set up its .+ app/u }).all()) await box.uncheck();
}

/** How long the API guard waits, once a test has ended, for the API calls its pages are still waiting on. */
const SETTLE_MS = 10_000;

/** The annotation type of a refusal the test expects (expectRefusal). */
const REFUSAL = "expected refusal";

type Guard = { apiGuard: boolean; apiGuardCheck: void };

/**
 * Mercbot asks for notifications as it opens, and reminds with a bar while they're off (notifyNudge.js): every spec runs
 * as a person who said not to be reminded, but a spec that tests them (optInNotifyNudge). A page init script.
 */
function noNotifyReminders() {
  if (localStorage.getItem("e2e.notifyNudge") !== "1") localStorage.setItem("mercbot.notify.noReminders", "1");
}

/** "METHOD /path?query" for a call to the app's API, or "" for any other request. */
function apiCall(request: PageRequest) {
  const { pathname, search } = new URL(request.url());
  return pathname.startsWith("/api/") ? `${request.method()} ${pathname}${search}` : "";
}

// How each browser engine reports a request the page itself cut off (by leaving it, or aborting it). Firefox says
// NS_ERROR_ABORT for an event stream still open when the page leaves for another site (a phone's sign-in, which
// reaches its hand-off page through the router and leaves from there), NS_BINDING_ABORTED for other calls.
const GAVE_UP = new Set(["net::ERR_ABORTED", "NS_BINDING_ABORTED", "NS_ERROR_ABORT", "Load request cancelled"]);

type GuardWindow = { e2eAttentionRequired: (text: string) => void; e2ePending?: () => string[] };

/** The API guard's watch over one browser context: it adds what it finds to `problems`. */
async function watchContext(context: BrowserContext, problems: string[]) {
  context.on("response", (response) => {
    const call = apiCall(response.request());
    if (call && response.status() >= 400 && !response.headers()[MADE_UP]) problems.push(`${response.status()} ${call}`);
  });
  context.on("requestfailed", (request) => {
    const call = apiCall(request);
    // A call the page gave up itself (it left the page, or no longer needed the answer) is no fault: each engine says
    // so in its own words (Chromium, Firefox, WebKit).
    const reason = request.failure()?.errorText || "failed";
    if (call && !GAVE_UP.has(reason)) problems.push(`no answer (${reason}): ${call}`);
  });
  // A context the test makes itself gets the test's own context's reminder setting too (see `context` below).
  await context.addInitScript(noNotifyReminders);
  await context.exposeBinding("e2eAttentionRequired", (_source, text: string) => problems.push(`"Attention required" dialog: ${text}`));
  await context.addInitScript(() => {
    const guard = window as unknown as GuardWindow;
    // The page's own calls to the API still on their way (e2ePending), which the guard asks each page for once the
    // test ends. A document that's left takes its calls with it, and can't be asked: Playwright doesn't say that the
    // browser cut them off, and may even report one only after the document has gone.
    const pending = new Map<number, string>();
    let next = 0;
    const send = window.fetch;
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const answer = send(input, init);
      const url = URL.parse(input instanceof Request ? input.url : String(input), location.href);
      if (!url?.pathname.startsWith("/api/")) return answer;
      const id = next++;
      pending.set(id, `${(init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase()} ${url.pathname}${url.search}`);
      return answer.finally(() => pending.delete(id));
    };
    guard.e2ePending = () => [...pending.values()];
    // Once its document is left (pagehide), what a page shows is never seen: the dialog for a call that leaving cut
    // off ("Network request failed.") isn't a fault, until the document is shown again.
    let left = false;
    addEventListener("pagehide", () => {
      left = true;
    });
    addEventListener("pageshow", () => {
      left = false;
    });
    const told = new Set<string>();
    new MutationObserver(() => {
      if (left) return;
      for (const title of document.querySelectorAll(".v-card-title")) {
        if (title.textContent?.trim() !== "Attention required") continue;
        const text = ((title.closest(".v-card") as HTMLElement | null)?.innerText || "").replace(/\s+/gu, " ").trim();
        if (!told.has(text)) {
          told.add(text);
          guard.e2eAttentionRequired(text);
        }
      }
    }).observe(document, { childList: true, subtree: true });
  });
}

/** The API calls the live documents of `contexts` are still waiting on. */
async function pendingCalls(contexts: BrowserContext[]) {
  const frames = contexts.flatMap((context) => context.pages()).flatMap((page) => page.frames());
  const asked = frames.map((frame) => frame.evaluate(() => (window as unknown as GuardWindow).e2ePending?.() ?? []).catch(() => []));
  return (await Promise.all(asked)).flat();
}

/**
 * The API guard around `run` (see `apiGuard` below), on `context` and every context made meanwhile: resolves with
 * the problems it found, once the calls still on their way have answered or `settleMs` has passed.
 */
export async function apiGuardProblems({ browser, context, settleMs = SETTLE_MS }: { browser: Browser; context: BrowserContext; settleMs?: number }, run: () => Promise<void>) {
  const problems: string[] = [];
  const contexts = [context];
  const watches = [watchContext(context, problems)];
  // A context the test makes itself (browser.newContext) is watched from its start; its watch's setup is
  // awaited with the others afterwards.
  const watchNew = (created: BrowserContext) => {
    const watch = watchContext(created, problems);
    watch.catch(() => {});
    contexts.push(created);
    watches.push(watch);
  };
  browser.on("context", watchNew);
  try {
    await watches[0];
    await run();
  } finally {
    browser.off("context", watchNew);
  }
  await Promise.all(watches);
  const deadline = Date.now() + settleMs;
  let pending = await pendingCalls(contexts);
  while (pending.length && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    pending = await pendingCalls(contexts);
  }
  for (const call of pending) problems.push(`no answer ${settleMs / 1000} s after the test: ${call}`);
  return problems;
}

export const test = base.extend<Guard>({
  // Every spec's own context, with the API guard or without it (install-section.spec.ts, an iPhone's Settings), so the
  // question doesn't cover the page and the bar doesn't move the shell down.
  context: async ({ context }, use) => {
    await context.addInitScript(noNotifyReminders);
    // Its CSRF secret, made before its page or the test asks for a token: two first reads of /api/session at once (the
    // page's own as it opens, homeApi's) would each make one, and the later answer's cookie would leave the other's token
    // refused (csrf-secret.spec.ts).
    await context.request.get("/api/session");
    await use(context);
  },
  // A person's own copy takes a change only from its own page, by its Origin (D-81): the test's own requests
  // (page.request) say they come from it, as the page's own do.
  extraHTTPHeaders: async ({ extraHTTPHeaders, baseURL }, use) => use(baseURL ? { ...extraHTTPHeaders, origin: new URL(baseURL).origin } : extraHTTPHeaders),
  // The API guard, for a spec with test.use({ apiGuard: true }): the test fails on any answer of 400 or
  // more from the app's API to its pages, unless the test made it up (MADE_UP) or checks for it
  // (expectRefusal), on a call that gets no answer at all, and on JSKIT's "Attention required" dialog,
  // which shows an error nothing in the page handled and takes every click until it's closed. A page that
  // asks the server about something that isn't there (a bot still being created, a message not saved yet)
  // shows up here at once. It watches every browser context the test uses, its own ones too, and once the
  // test ends it waits up to SETTLE_MS for the calls still on their way, so an answer that comes late is
  // checked as well, and a call still unanswered then counts as one that never got an answer. A call the
  // page gives up, or leaves behind with its document, isn't waited for. The test's own requests
  // (page.request) aren't the page's and aren't checked.
  apiGuard: [false, { option: true }],
  apiGuardCheck: [async ({ browser, context, apiGuard }, use, testInfo) => {
    if (!apiGuard) return use();
    const problems = await apiGuardProblems({ browser, context }, use);
    const expected = new Set(testInfo.annotations.filter(({ type }) => type === REFUSAL).map(({ description }) => description));
    expect(problems.filter((problem) => !expected.has(problem)), "the page's API answers of 400 or more, its calls with no answer, and JSKIT's error dialog").toEqual([]);
  }, { auto: true }]
});

/**
 * Refusals the test checks for, such as "401 POST /api/login" for a wrong password: the page asks for something it
 * mustn't get and shows the refusal. The API guard leaves each one alone in that test, wherever it comes.
 */
export function expectRefusal(...calls: string[]) {
  for (const call of calls) test.info().annotations.push({ type: REFUSAL, description: call });
}

/**
 * The contrast ratio (WCAG 2) of an element's text, or of its focus ring, against what shows behind it, read once the
 * animations of what it shows are finished (readable.ts settledScreen, near the element; it throws, naming each, when
 * they never settle): the text (or the ring, drawn outside the element) and
 * each background under it, from its own (for the ring, its parent's) out to the first that leaves nothing showing
 * through, composed as the browser composes them, each element's opacity on all it holds. Any colour the page computes
 * (rgb(), color(srgb ...), oklch() ...) is read as the pixel it paints. Also the ring's style and width.
 *
 * A contrast it can't decide is not a pass: it throws, saying why, when a background is an image or a gradient, an
 * element on the way blends or filters what it draws, nothing opaque lies behind the text, or (for text) something
 * else at the text's first line paints between the text and its background or over it.
 */
async function contrastBehind(target: Locator, ring: boolean) {
  await target.scrollIntoViewIfNeeded();
  const [stillAnimating] = stillAnimatingFindings(await settledScreen(target.page(), target));
  if (stillAnimating) throw new Error(`The contrast read is ${stillAnimating}`);
  const read = await target.evaluate((element, ring) => {
    type Colour = { r: number; g: number; b: number; a: number };
    const name = (node: Element) => `${node.tagName.toLowerCase()}${node.id ? `#${node.id}` : ""}${[...node.classList].slice(0, 3).map((name) => `.${name}`).join("")}`;
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    // A colour as the sRGB pixel it paints, premultiplied by its alpha.
    const pixel = (value: string): Colour => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
      return { r: (r * a) / 255, g: (g * a) / 255, b: (b * a) / 255, a: a / 255 };
    };
    const over = (top: Colour, under: Colour): Colour => ({
      r: top.r + under.r * (1 - top.a), g: top.g + under.g * (1 - top.a), b: top.b + under.b * (1 - top.a), a: top.a + under.a * (1 - top.a)
    });
    const faded = (colour: Colour, opacity: number): Colour => ({ r: colour.r * opacity, g: colour.g * opacity, b: colour.b * opacity, a: colour.a * opacity });
    const undecided: string[] = [];
    const own = getComputedStyle(element);
    let front = pixel(ring ? own.outlineColor : own.color);
    let behind: Colour = { r: 0, g: 0, b: 0, a: 0 };
    const chain: Element[] = [];
    for (let node: Element | null = element; node && behind.a < 1; node = node.parentElement) {
      const style = getComputedStyle(node);
      chain.push(node);
      if (!ring || node !== element) {
        if (style.backgroundImage !== "none") undecided.push(`${name(node)} has a background image or gradient (${style.backgroundImage.slice(0, 60)})`);
        const background = pixel(style.backgroundColor);
        front = over(front, background);
        behind = over(behind, background);
      }
      if (style.filter !== "none" || style.backdropFilter !== "none" || style.mixBlendMode !== "normal") {
        undecided.push(`${name(node)} blends or filters what it draws (filter ${style.filter}, backdrop-filter ${style.backdropFilter}, mix-blend-mode ${style.mixBlendMode})`);
      }
      const opacity = Number(style.opacity);
      front = faded(front, opacity);
      behind = faded(behind, opacity);
    }
    if (behind.a < 0.999) undecided.push("nothing opaque lies behind it");
    if (!ring) {
      // What paints at the middle of the text's first line, from the top: the text's own element and what it holds, then
      // the elements composed above, down to the opaque one. Anything else that paints there lies over the text or
      // between it and its background.
      const range = document.createRange();
      range.selectNodeContents(element);
      const line = [...range.getClientRects()].find((rect) => rect.width > 0 && rect.height > 0) ?? element.getBoundingClientRect();
      const last = chain.at(-1)!;
      for (const node of document.elementsFromPoint(line.left + line.width / 2, line.top + line.height / 2)) {
        if (node === last) break;
        if (element.contains(node) || chain.includes(node)) continue;
        const style = getComputedStyle(node);
        if (Number(style.opacity) === 0 || style.visibility !== "visible") continue;
        if (pixel(style.backgroundColor).a === 0 && style.backgroundImage === "none") continue;
        undecided.push(`${name(node)} paints at the text, over it or between it and its background`);
        break;
      }
    }
    const opaque = ({ r, g, b, a }: Colour) => ({ r: r / a, g: g / a, b: b / a });
    const luminance = ({ r, g, b }: { r: number; g: number; b: number }) => {
      const [red, green, blue] = [r, g, b].map((channel) => (channel / 255 <= 0.04045 ? channel / 255 / 12.92 : ((channel / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    };
    const [light, dark] = [luminance(opaque(front)), luminance(opaque(behind))].sort((first, second) => second - first);
    return { undecided, name: name(element), ratio: (light + 0.05) / (dark + 0.05), style: own.outlineStyle, width: Number.parseFloat(own.outlineWidth) };
  }, ring);
  if (read.undecided.length > 0) throw new Error(`The contrast of ${read.name}${ring ? "'s focus ring" : ""} can't be decided: ${read.undecided.join("; ")}`);
  return { ratio: read.ratio, style: read.style, width: read.width };
}

/**
 * The contrast ratio (WCAG 2) of an element's text against what shows behind it. Text in its background's own colour,
 * as a selected segment's label drawn in the segment's colour, is about 1; WCAG asks body text for 4.5.
 */
export async function textContrast(target: Locator) {
  return (await contrastBehind(target, false)).ratio;
}

/**
 * An element's focus ring: its style, width and contrast against what's behind it. Material 3 asks a focus indicator
 * for at least 3:1; a browser's own ring (style "auto") is drawn in the browser's colours, which the page can't vouch for.
 */
export async function focusRing(target: Locator) {
  return contrastBehind(target, true);
}

/**
 * Holds an app's draft reads (POST `path`, version draft, those `which` picks) on their way, as a slow first read of a
 * new practice copy is (D-71), so they're still waited for while Reset or Publish clears the copy they read. Released,
 * each gets the answer the server gives a read the clearing caught in between (409, apps_practice_gone), unless the page
 * has dropped it; release() answers how many the page still waited for. Its 409 isn't made up (MADE_UP): one the page
 * waited for also fails the API guard.
 */
export async function holdDraftReads(page: Page, path: string, which: (read: Record<string, unknown>) => boolean = () => true) {
  const held: Route[] = [];
  let holding = true;
  await page.route(path, (route) => {
    const read = route.request().postDataJSON();
    return holding && read?.version === "draft" && which(read) ? held.push(route) : route.fallback();
  });
  const gone = { status: 409, contentType: "application/json", body: JSON.stringify({ error: "This practice data was just reset or cleared. Reload the preview to start again.", code: "apps_practice_gone" }) };
  return {
    held: () => held.length,
    stopHolding: () => {
      holding = false;
    },
    async release() {
      const answered = await Promise.all(held.map(async (route) => {
        const answer = route.request().response();
        await route.fulfill(gone).catch(() => {});
        return answer;
      }));
      await page.unroute(path);
      return answered.filter(Boolean).length;
    }
  };
}

/**
 * A spec's cleanups, called once at its top: `cleanup.after(work)` releases what a test made (a bot, a home, a person, a
 * chat, a connection) once the test ends, newest first, in an afterEach, which runs after a timed-out test too, where a
 * finally in the test's body is skipped and what it made would stay behind for the next spec on the worker
 * (tests/support/cleanupStack.mjs: one that fails doesn't stop the others, and fails the test).
 */
export const cleanupAfterEach = () => cleanupStack({ after: (work: () => unknown) => test.afterEach(work) });

/** The fixtures' home: the first home of the copy's one person, at the address "you" (tests/support/fixtures.mjs). */
export const HOME = "/w/you";

/**
 * The worker's test database, for what a test seeds or checks itself; `destroy()` it when the test ends. It is the
 * worker's own Test Preview's copy, which JSKIT's harness names in the worker's environment from the prepare module's
 * (tests/support/browserTestServers.mjs), a local run's and a host's alike.
 */
export const connectTestDb = () => knexLib({
  client: "pg",
  connection: { host: process.env.DB_HOST, port: Number(process.env.DB_PORT) || 5432, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.BROWSER_TEST_DB_NAME }
});

type Json = Record<string, any>;

/**
 * The test's own calls to a home's API (page.request, with JSKIT's CSRF token), under /api/w/<slug>: each expects an
 * answer of 2xx, naming the call and its answer when it isn't, and resolves with its JSON. `answer` gives the raw
 * response, for a test that checks a refusal.
 */
export async function homeApi(page: Page, home = HOME) {
  const { csrfToken } = await (await page.request.get("/api/session")).json();
  const headers = { "csrf-token": csrfToken };
  const at = (path: string) => `/api${home}${path}`;
  const answer = (method: string, path: string, data?: unknown) =>
    page.request.fetch(at(path), { method, headers, ...(data === undefined ? {} : { data }) });
  const call = async (method: string, path: string, data?: unknown): Promise<Json> => {
    const response = await answer(method, path, data);
    const text = await response.text();
    expect(response.ok(), `${method} ${at(path)} answered ${response.status()}: ${text}`).toBe(true);
    return text ? JSON.parse(text) : {};
  };
  return {
    headers,
    get: (path: string) => call("GET", path),
    post: (path: string, data: unknown = {}) => call("POST", path, data),
    patch: (path: string, data: unknown) => call("PATCH", path, data),
    put: (path: string, data: unknown) => call("PUT", path, data),
    del: (path: string) => call("DELETE", path),
    answer
  };
}

/** The page's next `method` call to `path` (the pathname itself, or one the pattern matches), once the server has answered it. */
export const answered = (page: Page, method: string, path: string | RegExp) =>
  page.waitForResponse((response) => {
    const pathname = new URL(response.url()).pathname;
    return response.request().method() === method && (typeof path === "string" ? pathname === path : path.test(pathname));
  });

/** The home's bot named `name` (GET /bots, the sidebar's Bots), or a failed expectation naming it. */
export async function botNamed(page: Page, name: string, home = HOME): Promise<Json> {
  const { bots } = await (await homeApi(page, home)).get("/bots");
  const bot = bots.find((entry: { name: string }) => entry.name === name);
  expect(bot, `${home} has a bot called ${name}`).toBeTruthy();
  return bot;
}

/**
 * A room made as New room's [Create] makes it (D-112, D15): Public unless `kind` is "private", named `title` (a room
 * needs one), its maker in it with its start line ("<Name> started this room."), and the people and bots named.
 * Resolves with the chat (the ChatView).
 */
export async function makeChat(page: Page, choice: { kind?: "public" | "private"; title?: string | null; people?: string[]; bots?: string[] }, home = HOME): Promise<Json> {
  const { chat } = await (await homeApi(page, home)).post("/chats", { kind: "public", title: null, people: [], bots: [], ...choice });
  return chat;
}

/** The person's direct chat with a bot, as its row in Bots or its card's [Message] opens it (made on first use). */
export async function directChat(page: Page, botId: string, home = HOME): Promise<Json> {
  const { chat } = await (await homeApi(page, home)).post(`/bots/${botId}/direct`);
  return chat;
}

/**
 * A bot a test made (makeBot): its id, its name and the person's direct chat with it, its id and the chat as the API
 * answered it (its seats among them).
 */
export type MadeBot = { id: string; name: string; chatId: string; chat: Json };

/**
 * A bot made through the API in the fixtures' home (or `home`), named `name`, on `template` when given (else Mercbot's
 * General helper), with the person's direct chat with it, where it starts, past its introduction: no page has opened
 * it, so no introduction, an AI call, has started. The test deletes it (deleteBot).
 */
export async function makeBot(page: Page, name: string, { template, home = HOME }: { template?: unknown; home?: string } = {}): Promise<MadeBot> {
  const { bot } = await (await homeApi(page, home)).post("/bots", { name, color: "#1E86FC", ...(template ? { template } : {}) });
  const chat = await directChat(page, String(bot.id), home);
  const knex = connectTestDb();
  try {
    await knex("conversations").where({ id: chat.id }).update({ onboarding_step: null });
  } finally {
    await knex.destroy();
  }
  return { id: String(bot.id), name, chatId: String(chat.id), chat };
}

/**
 * Deletes a bot a test made in the fixtures' home (or `home`), and its direct chats with it. The page is left first:
 * still open on the bot's chat, it would go on reading it, and the API guard would see those reads refused once it's
 * gone.
 */
export async function deleteBot(page: Page, botId: string, home = HOME) {
  if (page.url() !== "about:blank") await page.goto("about:blank");
  await (await homeApi(page, home)).del(`/bots/${botId}`);
}

/** Sends `text` in the bot's direct chat and resolves once the bot's reply is in. */
export async function say(page: Page, bot: MadeBot, text: string) {
  const composer = shell.chat(page).getByRole("textbox", { name: `Message ${bot.name}` });
  const replied = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith(`/chats/${bot.chatId}/reply`));
  await composer.fill(text);
  await composer.press("Enter");
  await replied;
}

/**
 * Skips one of the page's own timed pauses instead of waiting it out in real time: an onboarding step's (chatsApi.js's
 * ONBOARDING_TIMING, 1.5 to 2.5 s each), the phone's install banner, a few seconds in, or a snackbar's 5 s. The page's clock, installed with
 * page.clock.install() before the page opened and otherwise running as usual, jumps `ms` ahead, which fires every timer
 * due by then, until `done` passes. A jump made before the page set its timer (its step was still being read) is made
 * again.
 */
export async function skipPause(page: Page, ms: number, done: () => Promise<unknown>) {
  await expect(async () => {
    await page.clock.fastForward(ms);
    await done();
  }).toPass({ intervals: [100], timeout: 20_000 });
}

/**
 * A home's shell at `query` (?chat=<id>, ?bot=<id>, &member=bot:<id>…), past the intro slides a person sees in their first home
 * when its welcome chat is made, once the shell shows.
 */
export async function openShell(page: Page, query = "", home = HOME) {
  await page.goto(`${home}${query}`);
  await pastIntro(page);
}

/** The shell, once it shows, past the intro slides a person sees in their first home (a second home skips them, D-36). */
export async function pastIntro(page: Page) {
  const next = page.getByRole("button", { name: "Next" });
  // The shell shows its sidebar, or on a phone the sidebar, the open chat, or what covers it: Details (a member's card) or
  // a dialog (Settings).
  const shown = shell.sidebar(page).or(shell.chat(page)).or(page.getByRole("complementary")).or(page.getByRole("dialog")).filter({ visible: true }).first();
  await expect(shown.or(next).first()).toBeVisible();
  if (await next.isVisible()) {
    for (let slide = 0; slide < 2; slide += 1) await next.click();
    await page.getByRole("button", { name: "Get started" }).click();
  }
  await expect(shown).toBeVisible();
}

/** Settings opened at `section` from the search palette (Ctrl+K, "Settings: <section>", Enter), as a person opens it. */
export async function settingsFromPalette(page: Page, section: string) {
  await page.keyboard.press("Control+k");
  await page.keyboard.type(`Settings: ${section}`);
  await page.keyboard.press("Enter");
}

/** A name as a regular expression matches it, its special characters escaped. */
const escaped = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/** The end of a faded row's description (a public room the person isn't in), as a screen reader hears it after its tip. */
export const FADED = /You're not in it yet: opening it joins you\.$/u;

/** What a draft's banner over its preview says: it works on practice data (D-71). */
export const PRACTICE_BANNER = "Practice data: changes here are thrown away when you publish.";

/** A draft's banner over its preview, by what it says (PRACTICE_BANNER). */
export const practiceBanner = (page: Page) => page.getByRole("alert").filter({ hasText: PRACTICE_BANNER });

/** The shell's parts as a person finds them (D-112): the sidebar, a chat's row, the open chat and Details. */
export const shell = {
  /** The sidebar: Search, the BotApp Center and Home files rows, the person's pinned chats, then Rooms (the everyone chat first), Apps, People and Bots. */
  sidebar: (page: Page) => page.getByRole("navigation", { name: "Chats" }),
  /** One of the sidebar's sections, each folding by its title and with its +. */
  section: (page: Page, name: "Rooms" | "Apps" | "People" | "Bots") => shell.sidebar(page).getByRole("region", { name, exact: true }),
  /** A pinned app's row in the sidebar's Apps section (D-151), or an app's whose bot the person talks to (D-147). */
  appRow: (page: Page, name: string) => shell.section(page, "Apps").getByRole("button", { name, exact: true }),
  /** A chat's row or pinned chip in the sidebar, by the name it shows ("<title>, private" for a private chat). */
  // A row is named by its chat and then its marks (", unread", ", mentioned you", ", draft"), so the name starts it.
  chatRow: (page: Page, name: string) =>
    shell.sidebar(page).getByRole("button", { name: new RegExp(`^${escaped(name)}(, |$)`, "u") }),
  /** A sidebar section's rows, in order: the buttons in its lists, but its "N more" and "Show fewer". */
  rows: (section: Locator) => section.getByRole("listitem").getByRole("button", { name: /^(?!\d+ more$|Show fewer$)/u }),
  /**
   * The section lists exactly `names`, in this order, each row's name its own, then its marks (", unread"…), as chatRow
   * anchors it. With `openMore`, its "N more" is opened first when it shows (People's and Bots' entries not talked with
   * in the last 14 days are under it).
   */
  async expectRows(section: Locator, names: string[], { openMore = false }: { openMore?: boolean } = {}) {
    const more = section.getByRole("button", { name: /^\d+ more$/u });
    if (openMore && await more.isVisible()) await more.click();
    const rows = shell.rows(section);
    await expect(rows).toHaveCount(names.length);
    for (const [at, name] of names.entries()) await expect(rows.nth(at)).toHaveAccessibleName(new RegExp(`^${escaped(name)}(, |$)`, "u"));
  },
  /** The page's address naming the chat `chatId` as the one open (?chat=<id>). */
  chatInAddress: (chatId: string) => new RegExp(`[?&]chat=${chatId}(&|$)`, "u"),
  /**
   * The chat panel: the open chat, named by its title, or "Chat" where to start (`name` picks one). It is the shell's one
   * named main landmark: an app's or Home files' own main has no name.
   */
  chat: (page: Page, name: string | RegExp = /\S/u) => page.getByRole("main", { name }),
  /** The open chat's composer, the panel's "Message <chat>" field. */
  composer: (page: Page) => shell.chat(page).getByRole("textbox", { name: /^Message /u }),
  /** Details beside what's shown: "Chat details", or "<Name>'s card". */
  details: (page: Page, name: string | RegExp) => page.getByRole("complementary", { name }),
  /** A bot's card in Details, by the bot's name ("<Name>'s card"). */
  botCard: (page: Page, name: string) => shell.details(page, `${name}'s card`),
  /** The open chat's chip in its header, by the chat's title ("<title> details"), which opens its Details. */
  chatChip: (page: Page, title: string) => shell.chat(page).getByRole("button", { name: `${title} details`, exact: true }),
  /** The open context menu's items, a submenu's too: the menu items of the menus showing. */
  menuItems: (page: Page) => page.getByRole("menu").getByRole("menuitem"),
  /**
   * The open question (Archive, Leave, Delete…), a dialog named by its question: the one named `name`, or the last opened,
   * above any it was asked from.
   */
  question: (page: Page, name?: string | RegExp) => (name === undefined ? page.getByRole("dialog").last() : page.getByRole("dialog", { name, exact: true }))
};

/**
 * A person's or a bot's row in People or Bots, by their name: one not talked with in the last 14 days is under the
 * section's "N more", which this opens first.
 */
export async function sidebarEntry(page: Page, section: "People" | "Bots", name: string) {
  const part = shell.section(page, section);
  const row = part.getByRole("button", { name, exact: true });
  const more = part.getByRole("button", { name: /^\d+ more$/u });
  await expect(row.or(more).first()).toBeVisible();
  if (!(await row.isVisible())) await more.click();
  await expect(row).toBeVisible();
  return row;
}

/** Attaches `files` in the open chat with the "+" button's Attach files, as a person does, and waits until each is up. */
export async function attachWithPlus(page: Page, files: Array<{ name: string; mimeType: string; buffer: Buffer }>) {
  const chooser = page.waitForEvent("filechooser");
  await shell.chat(page).getByRole("button", { name: "Add files and more" }).click();
  await page.getByRole("menu", { name: "Add files and more" }).getByRole("menuitem", { name: "Attach files", exact: true }).click();
  await (await chooser).setFiles(files);
  for (const file of files) await expect(shell.chat(page).getByRole("button", { name: `Preview ${file.name}` })).not.toHaveAttribute("aria-disabled", "true");
}

/** A new home of the copy's one person, named `name`, made as New home makes it: its slug and address. */
export async function newHome(page: Page, name: string) {
  const { csrfToken } = await (await page.request.get("/api/session")).json();
  const made = await page.request.post("/api/workspaces", {
    headers: { "csrf-token": csrfToken, "content-type": "application/vnd.api+json", accept: "application/vnd.api+json" },
    data: JSON.stringify({ data: { type: "workspaces", attributes: { name } } })
  });
  expect(made.ok(), await made.text()).toBe(true);
  const slug = String((await made.json()).data.attributes.slug);
  return { slug, path: `/w/${slug}` };
}

/**
 * The home's list of apps read once, as a page's first open reads it, so what that read makes is there before any page
 * opens and no bot comes in while a spec watches the page: Calendar and Calendar's bot Planner (D-277), and the home's
 * main bot when it has none (D-169). A home made for a spec calls it once its own bots are in.
 */
export async function homeOpened(page: Page, path: string) {
  await (await homeApi(page, path)).get("/apps");
}

/**
 * Removes a home a test made, and the people it made for it (`users`): the page, if given, leaves first, so it reads
 * nothing of the home while it goes (a test that timed out has no page left). Its chats and bots go first (a bot's
 * template keeps its home's templates until the bot goes) and its usage (no foreign key), then the home, which takes
 * every other row with its workspace_id (ON DELETE CASCADE), then its AnyAPI records and practice copies (tenant ws:<home>), which name it only in their tenant.
 */
export async function removeHome(knex: Knex, homeId: string, { page, users = [] }: { page?: Page; users?: string[] } = {}) {
  if (page && !page.isClosed() && page.url() !== "about:blank") await page.goto("about:blank").catch(() => null);
  await knex("conversations").where({ workspace_id: homeId }).del();
  await knex("bots").where({ workspace_id: homeId }).del();
  // Usage is kept by home with no foreign key (its tables are partitioned by day and month), so it goes by hand.
  for (const table of ["usage_events", "usage_daily", "usage_monthly"]) await knex(table).where({ workspace_id: homeId }).del();
  await knex("workspaces").where({ id: homeId }).del();
  for (const table of ["any_links", "any_records"]) await ofTenant(knex(table), homeId).del();
  await ofTenant(knex("any_resource_configs"), homeId).del();
  if (users.length) await knex("users").whereIn("id", users).del();
}

/** `query` narrowed to a home's AnyAPI rows: its own tenant (ws:<home>) and its practice copies' (ws:<home>:p:<copy>). */
const ofTenant = (query: Knex.QueryBuilder, homeId: string) => query.where({ tenant_id: `ws:${homeId}` }).orWhereLike("tenant_id", `ws:${homeId}:p:%`);

/**
 * Someone else's home, as one the copy's person was invited into: its owner, a person made for it called `owner`, and
 * the copy's one person (the fixtures' home's owner) a member. Named `<name> <stamp>`, at `<slug>-<stamp>`. `remove`
 * deletes it with everything in it, and its owner (removeHome; the page, if given, leaves first).
 */
export async function othersHome(knex: Knex, { owner = "Kim", name, slug }: { owner?: string; name: string; slug: string }) {
  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  const person = String((await knex("workspaces").where({ slug: HOME.split("/").pop() }).first()).owner_user_id);
  const [ownerId] = await newPeople({ knex }, [owner], { stamp });
  const { homeId, slug: homeSlug } = await homeOfItsOwn({ knex }, ownerId, { members: [person], name: `${name} ${stamp}`, slug, settings: true, stamp });
  const remove = (page?: Page) => removeHome(knex, homeId, { page, users: [ownerId] });
  return { homeId, slug: homeSlug, path: `/w/${homeSlug}`, name: `${name} ${stamp}`, owner: ownerId, person, stamp, remove };
}

/** A chat between two people of a home, as the server makes one: Private, untitled, the pair in one order. Its id. */
export async function personChat(knex: Knex, homeId: string, one: string, other: string) {
  const [low, high] = [one, other].sort((a, b) => Number(a) - Number(b));
  const [chat] = await knex("conversations").insert({
    workspace_id: homeId, kind: "private", title: null, made_by: one, direct_user_id: low, direct_person_id: high
  }).returning("id");
  await knex("chat_people").insert([one, other].map((userId) => ({ conversation_id: chat.id, workspace_id: homeId, user_id: userId })));
  return String(chat.id);
}

/** The people homeWithBen makes members, in order; past them, "Person N". */
const PEOPLE = ["Ben Rossi", "Cara Bianchi", "Dario Conti", "Elena Greco", "Fabio Ricci", "Giulia Marino", "Hugo Bruno"];
/** The owner's bots homeWithBen makes, in order, with their colours; past them, "Bot NN". */
const BOTS = [["Chef", "#E65100"], ["Shopper", "#1E86FC"]];

/**
 * A home of the test's own, made as New home makes it, with `people` members (the first Ben Rossi, then Cara Bianchi…),
 * `bots` of the owner's (the first Chef, then Shopper, then Bot 03…), the first of them the home's main bot when `main`,
 * and what its first open makes (homeOpened): its main bot Mercbot when none of its own is, and Calendar with Planner.
 * `remove` deletes it with everything in it, and the people.
 */
export async function homeWithBen(page: Page, knex: Knex, { people = 1, bots = 1, main = false }: { people?: number; bots?: number; main?: boolean } = {}) {
  const stamp = Date.now().toString(36);
  const { slug } = await newHome(page, `Hilltop ${stamp}`);
  const home = await knex("workspaces").where({ slug }).first();
  const homeId = String(home.id);
  const owner = String(home.owner_user_id);
  const peopleIds: string[] = people ? await newPeople({ knex }, Array.from({ length: people }, (_, at) => PEOPLE[at] || `Person ${at + 1}`), { stamp }) : [];
  if (peopleIds.length) {
    await knex("workspace_memberships").insert(peopleIds.map((userId) => ({ workspace_id: homeId, user_id: userId, role_sid: "member", status: "active" })));
  }
  const botIds: string[] = [];
  for (let at = 0; at < bots; at += 1) {
    const [name, color] = BOTS[at] || [`Bot ${String(at + 1).padStart(2, "0")}`, "#E65100"];
    const [row] = await knex("bots").insert({ made_by: owner, workspace_id: homeId, name, color, library_template: "general", is_main: main && at === 0 }).returning("id");
    botIds.push(String(row.id));
  }
  await homeOpened(page, `/w/${slug}`);
  const remove = () => removeHome(knex, homeId, { page, users: peopleIds });
  return { slug, path: `/w/${slug}`, homeId, name: String(home.name), owner, ben: peopleIds[0], people: peopleIds, chef: botIds[0], bots: botIds, stamp, remove };
}

/** A home of the test's own (homeWithBen), with Ben Rossi a member and two bots of the owner's, Chef and Shopper. */
export async function homeWithShopper(page: Page, knex: Knex) {
  const home = await homeWithBen(page, knex, { bots: 2 });
  return { ...home, shopper: home.bots[1] };
}

type HomeTable = { table: string; key: string[]; json: string[]; generated: string[]; byHome: boolean; unkept?: string[] };
type HomeRows = Map<string, Map<string, Json>>;
/** What a home's first open makes, once (starterApps.js): its starter apps, then Calendar, each marked done in its app settings. */
const FIRST_OPEN_DONE = ["starter_apps_at", "sample_calendar_at"];

/**
 * The home's first open's work (FIRST_OPEN_DONE), started by homeOpened and waited for, whichever read started it: its
 * starter apps add fields to its tables (To-dos links Contacts, so the shared Contacts table's fields come too), so a
 * spec reading a table of the fixtures' home reads it once they're in. Answers the home's id.
 */
export async function firstOpenDone(page: Page, knex: Knex, slug: string) {
  const { id } = await knex("workspaces").where({ slug }).first("id");
  const homeId = String(id);
  await homeOpened(page, `/w/${slug}`);
  // A read begun before homeOpened's (a page's, an earlier file's) may have taken the work: its marks are waited for.
  await expect.poll(async () => {
    const settings = await knex("app_settings").where({ workspace_id: homeId }).first(FIRST_OPEN_DONE);
    return FIRST_OPEN_DONE.filter((mark) => !settings?.[mark]);
  }, { message: `the home /w/${slug}: its first open's work isn't done: open it first (homeOpened, fix-hang.md)` }).toEqual([]);
  return homeId;
}

/**
 * A home's rows kept once its first open's work is done, for a spec that changes the fixtures' home and must leave it as
 * it found it for the files after it on the same Test Preview. That work (To-dos, List items, Calendar with Planner:
 * seconds of installs, D-130, D-277) is started by the home's first read of its apps, homeOpened's, a page's, and
 * finished here before anything is kept, whichever read started it. Kept without it, each test's first open of the home
 * started it again, the test ended first, and `restore()` deleted a table the work was still adding a field to: the
 * work's transaction waits on AnyAPI's own, on another connection, which waited on the restore's, a wait PostgreSQL can't
 * see as a deadlock; the restore hung, and with it the server's reads of the home (fix-hang.md). Kept are every table
 * with a workspace_id (partitioned ones by their parent), and its AnyAPI records and practice copies (tenant ws:<home>,
 * ws:<home>:p:<copy>), with their resources' field and relationship slots (by resource_config_id: a slot left behind by
 * a field the file added would make AnyAPI refuse the table's next declaration, and every read of the home's records
 * with it). A slot is kept by what names it in its resource (AnyAPI's own unique keys), not its id or its times: a server
 * declaring a table again writes the same slots under new ids, which is nothing to put back, and a restore by id would
 * miss the slot it replaced and bring back one its new row holds.
 * `restore()` puts back each row that changed, brings back each that went and deletes each that came, then, when it
 * changed anything, tells the servers the home's apps changed (the "apps-registry" notice, as a registry change sends
 * it), so none keeps the changed tables in memory.
 * `changes()` names each table whose rows differ from those kept.
 */
export async function keepHome(page: Page, knex: Knex, slug: string) {
  const homeId = await firstOpenDone(page, knex, slug);
  const { rows: tables } = await knex.raw(`
    select c.relname as "table",
      coalesce((select array_agg(a.attname::text order by a.attnum) from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey) where i.indrelid = c.oid and i.indisprimary), '{}') as "key",
      coalesce((select array_agg(a.attname::text) from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and a.atttypid in ('json'::regtype, 'jsonb'::regtype)), '{}') as "json",
      coalesce((select array_agg(a.attname::text) from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and a.attgenerated <> ''), '{}') as "generated",
      exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'workspace_id' and not a.attisdropped) as "byHome"
    from pg_class c
    where c.relnamespace = current_schema()::regnamespace and c.relkind in ('r', 'p') and not c.relispartition
      and (c.relname in ('any_records', 'any_links', 'any_resource_configs', 'any_field_configs', 'any_relationship_configs')
        or exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'workspace_id' and not a.attisdropped))
    order by 1`) as { rows: HomeTable[] };
  const slots = new Set(["any_field_configs", "any_relationship_configs"]);
  const SLOT_KEYS: Record<string, string[]> = { any_field_configs: ["resource_config_id", "field_name"], any_relationship_configs: ["resource_config_id", "relationship_name"] };
  for (const spec of tables) if (SLOT_KEYS[spec.table]) Object.assign(spec, { key: SLOT_KEYS[spec.table], unkept: ["id", "created_at", "updated_at"] });
  const scoped = (db: Knex, { table, byHome }: HomeTable) => {
    if (byHome) return db(table).where({ workspace_id: homeId });
    if (slots.has(table)) return db(table).whereIn("resource_config_id", ofTenant(db("any_resource_configs").select("id"), homeId));
    return ofTenant(db(table), homeId);
  };
  // Each row by its key's values (its primary key, a slot's SLOT_KEYS); a table with none (usage's), by the whole row, counted.
  const rowKey = (spec: HomeTable, row: Json) => JSON.stringify(spec.key.length ? spec.key.map((column) => row[column]) : row);
  const read = async (): Promise<HomeRows> => {
    const all: HomeRows = new Map();
    for (const spec of tables) {
      const rows = new Map<string, Json>();
      for (const found of await scoped(knex, spec)) {
        const row = spec.unkept ? Object.fromEntries(Object.entries(found).filter(([column]) => !spec.unkept!.includes(column))) : found;
        const at = rowKey(spec, row);
        rows.set(spec.key.length ? at : `${at}#${[...rows.keys()].filter((seen) => seen.startsWith(at)).length}`, row);
      }
      all.set(spec.table, rows);
    }
    return all;
  };
  const kept = await read();
  const same = (first: Json, second: Json) => JSON.stringify(first) === JSON.stringify(second);
  const changed = (now: HomeRows) => tables.filter(({ table }) => {
    const [before, after] = [kept.get(table)!, now.get(table)!];
    return before.size !== after.size || [...before].some(([at, row]) => !after.has(at) || !same(row, after.get(at)!));
  });
  // A row as written back: its JSON columns as JSON text (an array would go as a PostgreSQL array), no generated column.
  const written = (spec: HomeTable, row: Json) => Object.fromEntries(Object.entries(row)
    .filter(([column]) => !spec.generated.includes(column))
    .map(([column, value]) => [column, spec.json.includes(column) && value !== null ? JSON.stringify(value) : value]));
  const byKey = (spec: HomeTable, row: Json) => Object.fromEntries(spec.key.map((column) => [column, row[column]]));
  /**
   * Puts the rows kept back, in one transaction. The server's own work on the home was done before they were kept (its
   * first open's), so a put-back has no work of the server's to race (fix-hang.md).
   */
  async function restore() {
    const now = await read();
    type Step = { what: string; run: (db: Knex) => Promise<unknown> };
    const inserts: Step[] = [];
    const updates: Step[] = [];
    const deletes: Step[] = [];
    for (const spec of changed(now)) {
      const [before, after] = [kept.get(spec.table)!, now.get(spec.table)!];
      if (!spec.key.length) {
        deletes.push({ what: `${spec.table}: its rows`, run: (db) => scoped(db, spec).del() });
        for (const row of before.values()) inserts.push({ what: `${spec.table}: a row back`, run: (db) => db(spec.table).insert(written(spec, row)) });
        continue;
      }
      for (const [at, row] of before) {
        if (!after.has(at)) inserts.push({ what: `${spec.table} ${at} back`, run: (db) => db(spec.table).insert(written(spec, row)) });
        else if (!same(row, after.get(at)!)) updates.push({ what: `${spec.table} ${at} as it was`, run: (db) => db(spec.table).where(byKey(spec, row)).update(written(spec, row)) });
      }
      for (const [at, row] of after) if (!before.has(at)) deletes.push({ what: `${spec.table} ${at} away`, run: (db) => db(spec.table).where(byKey(spec, row)).del() });
    }
    if (!updates.length && !deletes.length && !inserts.length) return;
    // Rows point at each other (an app at its versions, a message at its chat): each step is tried in turn, one that
    // fails for a row not yet back or not yet gone tried again after the others, until a round leaves nothing to do.
    await knex.transaction(async (trx) => {
      let pending = [...updates, ...deletes, ...inserts];
      while (pending.length) {
        const failed: Array<Step & { error: unknown }> = [];
        for (const step of pending) {
          try {
            await trx.transaction((point) => step.run(point));
          } catch (error) {
            failed.push({ ...step, error });
          }
        }
        if (failed.length === pending.length) {
          throw new Error(`The home couldn't be put back: ${failed.map(({ what, error }) => `${what}: ${(error as Error).message}`).join("; ")}`);
        }
        pending = failed;
      }
    });
    await knex.raw("select pg_notify('mercbot_notices', ?)", [JSON.stringify({ topic: "apps-registry", key: homeId, event: {} })]);
  }
  return {
    homeId,
    changes: async () => changed(await read()).map(({ table }) => table),
    restore
  };
}

/**
 * Whether the composer is as tall as its text needs, as useComposerLines counts it: one line (22 px) while the text fits
 * beside its buttons, else 20 px a line, 2 to 6 lines, measured here from the field's own text at its own width. It is
 * measured with transitions off: the specs' reduced motion gives every element a 1 ms one, which would keep the field
 * at its old height as it is read.
 */
export const composerFits = (page: Page) => shell.composer(page).evaluate((field: HTMLTextAreaElement) => {
  const height = field.offsetHeight;
  const { height: set, transition } = field.style;
  field.style.transition = "none";
  field.style.height = "0px";
  const needs = field.scrollHeight;
  field.style.height = set;
  void field.offsetHeight;
  field.style.transition = transition;
  return height === 22 ? needs <= 22 : height === Math.min(6, Math.max(2, Math.round(needs / 20))) * 20;
});

export { seedChat, seedMessage, seedMessages } from "../support/chatFixtures.mjs";
export { expect };
export type { Browser, Page, Route } from "@playwright/test";

/**
 * A spec that tests Mercbot's notifications question and bar (notifyNudge.js): from the page's next load, as a person
 * who hasn't said not to be reminded. Later loads keep whatever the page itself chose then.
 */
export async function optInNotifyNudge(page: Page) {
  await page.addInitScript(() => {
    if (localStorage.getItem("e2e.notifyNudge") === "1") return;
    localStorage.setItem("e2e.notifyNudge", "1");
    localStorage.removeItem("mercbot.notify.noReminders");
  });
}
