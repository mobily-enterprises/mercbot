import { expect, type BrowserContext, type Locator, type Page } from "@playwright/test";
import type { Excuse } from "./axe";
import type { DrawnOn } from "./readable";

// What amazing mode's journey walks share (amazing-journeys-m2, -m4, -m5 and -m6.spec.ts; plan items 21, 32, 41, 45): the device
// put in amazing mode, taps counted as amazing-journeys.md counts them, the plan's four sizes, and where a thing stands on
// the screen.

/** The plan's four sizes (plan.md, Ground rules: Tests): two phones, a phone on its side, a computer. */
export const SIZES = [
  { width: 360, height: 640 },
  { width: 390, height: 844 },
  { width: 640, height: 360 },
  { width: 1280, height: 800 }
] as const;
/** A computer's size, where each journey walks once. */
export const COMPUTER = { width: 1280, height: 800 };

/**
 * The small screen's "Off" (MercbotScreenSlot.vue, plan item 12): white at 70% straight on the drawn computer's dark glass
 * (the scene's `tvScreen`, 8.2:1 on the lightest glass of any scene, #1C2533), its glint in the glass's top corner, clear
 * of the word. Neither audit sees the drawing through the word's own transparent box: axe can't decide it (OFF_ON_GLASS
 * excuses it there), and readable.ts measures it on the glass drawn under it (OFF_DRAWN_ON).
 */
export const OFF_ON_GLASS: Excuse = { text: "Off", reason: "imgNode", why: "the small screen's word on the drawn computer's dark glass; axe can't see the drawing under it, readable.ts measures it there" };
export const OFF_DRAWN_ON: DrawnOn = { text: "Off", why: "the small screen's word straight on the drawn computer's glass" };

/** The classes noted as they come, by what names their element (amazingDevice). */
const NOTED: Record<string, string> = { "mb-landed": "data-message-id", "mb-landed--still": "data-message-id", "mb-room-call--ringing": "data-call" };

/**
 * This device in amazing mode (shellPreferences.js, this device's localStorage), set as the test's first page opens (a
 * reload keeps what the page itself noted since): past its first room and first sight of Mercbot unless `firstVisit`,
 * and last seen `away` ms ago (0: just now, so no While you were away). As the page runs:
 * - every class a landing or a ringing call puts on an element is noted as it comes (a glow lasts 600 ms, a ring
 *   900 ms), so a test reads that it happened however short it was (`noted`);
 * - every Element.animate's properties are kept (but a jump's, one taking no time), so a test reads how a move went
 *   (`animatedSince`; morph.js animates so);
 * - a sign-in window the page opens (window.open) is noted, not opened: a provider's page is outside this copy
 *   (`openedWindows`).
 */
export async function amazingDevice(target: Page | BrowserContext, { away = 0, firstVisit = false } = {}) {
  await target.addInitScript(({ away: ago, firstVisit: first, watched }) => {
    const key = "mercbot.shell";
    if (!window.sessionStorage.getItem("e2e.amazing")) {
      window.sessionStorage.setItem("e2e.amazing", "1");
      const kept = JSON.parse(window.localStorage.getItem(key) || "{}");
      const seen = first ? { firstLookSeen: false, roomEntries: 0, mercbotTapHints: 0 } : { firstLookSeen: true, roomEntries: 20, mercbotTapHints: 3 };
      window.localStorage.setItem(key, JSON.stringify({ ...kept, mode: "amazing", ...seen, lastSeen: Date.now() - ago }));
    }
    const noted: Array<{ what: string; id: string }> = [];
    const animated: string[][] = [];
    const animatedOn: string[] = [];
    const opened: string[] = [];
    Object.assign(window, { notedClasses: noted, animatedProperties: animated, animatedElements: animatedOn, openedWindows: opened });
    const note = (element: Element, oldClasses: string[] = []) => {
      for (const [what, id] of Object.entries(watched)) {
        if (element.classList?.contains(what) && !oldClasses.includes(what)) noted.push({ what, id: element.getAttribute(id) || "" });
      }
    };
    new MutationObserver((changes) => {
      for (const change of changes) {
        if (change.type === "attributes") note(change.target as Element, (change.oldValue || "").split(/\s+/u));
        for (const node of change.addedNodes) {
          if (!(node instanceof Element)) continue;
          for (const element of [node, ...node.querySelectorAll(Object.keys(watched).map((name) => `.${name}`).join(","))]) note(element);
        }
      }
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"], attributeOldValue: true });
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (keyframes, options) {
      const frames = Array.isArray(keyframes) ? keyframes : keyframes ? [keyframes] : [];
      // A move that takes no time is a jump, no motion: not kept.
      const duration = typeof options === "number" ? options : Number(options?.duration ?? 0);
      if (!(duration > 0)) return animate.call(this, keyframes, options);
      animated.push([...new Set(frames.flatMap((frame) => Object.keys(frame || {}).filter((name) => !["offset", "easing", "composite"].includes(name))))]);
      animatedOn.push(`${this.tagName.toLowerCase()}.${[...this.classList].join(".")}`);
      return animate.call(this, keyframes, options);
    };
    window.open = ((url?: string | URL) => {
      opened.push(String(url));
      return null;
    }) as typeof window.open;
  }, { away, firstVisit, watched: NOTED });
}

type Noted = { notedClasses: Array<{ what: string; id: string }>; animatedProperties: string[][]; animatedElements: string[]; openedWindows: string[] };

/** The classes noted since the page opened (amazingDevice). */
export const noted = (page: Page) => page.evaluate(() => (window as unknown as Noted).notedClasses);
/** How many times a room's call rang. */
export const rangFor = async (page: Page, chatId: string) => (await noted(page)).filter(({ what, id }) => what === "mb-room-call--ringing" && id === chatId).length;
/** How a message was landed on: its glows, "mb-landed" or "mb-landed--still". */
export const landedOn = async (page: Page, messageId: string) => (await noted(page)).filter(({ what, id }) => what.startsWith("mb-landed") && id === messageId).map(({ what }) => what);
/** How many moves the page has animated (Element.animate) so far. */
export const animatedCount = (page: Page) => page.evaluate(() => (window as unknown as Noted).animatedProperties.length);
/** The properties every Element.animate since `from` moved. */
export const animatedSince = (page: Page, from: number) => page.evaluate((at) => (window as unknown as Noted).animatedProperties.slice(at), from);
/** What each Element.animate since `from` moved, as "element.classes: properties", for a failure's reader. */
export const animatedWhereSince = (page: Page, from: number) => page.evaluate((at) => {
  const seen = window as unknown as Noted;
  return seen.animatedProperties.slice(at).map((properties, index) => `${seen.animatedElements[at + index]}: ${properties.join(", ")}`);
}, from);
/** The windows the page opened (window.open), in order. */
export const openedWindows = (page: Page) => page.evaluate(() => (window as unknown as Noted).openedWindows);

/**
 * A tap on a thing that floats while it waits (Mercbot awake bobs up and down, D-44), which Playwright never finds still:
 * seen first, then pressed where it is.
 */
export async function tapMoving(target: Locator) {
  await expect(target).toBeVisible();
  await target.click({ force: true });
}

/**
 * Where a drawn thing stands: the part of its button the room's picture and the window show (`seen`), and whether its
 * middle there is its own (`onTop`), as a finger landing there would be. A thing the picture doesn't show is dragged
 * into view (a phone sees the world's middle) or reached from Mercbot's menu.
 */
export async function seenInScene(target: Locator) {
  return target.evaluate((button) => {
    const box = button.getBoundingClientRect();
    const scene = (button.closest(".mb-scene") || document.documentElement).getBoundingClientRect();
    const left = Math.max(box.left, scene.left, 0);
    const right = Math.min(box.right, scene.right, window.innerWidth);
    const top = Math.max(box.top, scene.top, 0);
    const bottom = Math.min(box.bottom, scene.bottom, window.innerHeight);
    const seen = { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
    const middle = seen.width && seen.height ? document.elementFromPoint(left + seen.width / 2, top + seen.height / 2) : null;
    const over = middle && !button.contains(middle) ? middle.closest("[aria-label]")?.getAttribute("aria-label") || middle.tagName : "";
    return { seen, onTop: Boolean(middle && button.contains(middle)), over, width: Math.round(seen.width), height: Math.round(seen.height) };
  });
}

/** Taps (clicks) counted, as amazing-journeys.md counts them. */
export function tapCounter() {
  let taps = 0;
  return {
    /** A tap; `moving` for a thing that floats while it waits (Mercbot awake), which is never still for Playwright. */
    async tap(target: Locator, { moving = false } = {}) {
      await (moving ? tapMoving(target) : target.click());
      taps += 1;
    },
    /** A tap on a drawn thing: at the middle of what the person sees of it (seenInScene), wherever that lands. */
    async touch(target: Locator) {
      const { seen } = await seenInScene(target);
      expect(seen.width * seen.height, "the thing is in sight").toBeGreaterThan(0);
      await target.page().mouse.click(seen.x + seen.width / 2, seen.y + seen.height / 2);
      taps += 1;
    },
    /** Typing and Enter: one tap, as sending a message is (amazing-journeys.md's conventions). */
    async send(target: Locator, text: string) {
      await target.fill(text);
      await target.press("Enter");
      taps += 1;
    },
    get taps() {
      return taps;
    }
  };
}

/** Once an element's own moves (a slide in, a ring, a card growing) have played. */
// A move cut short (a ring's class taken off) ends there too; a loop that never ends (a scene's ambient motion) isn't
// waited for.
export const settled = (target: Locator) => target.evaluate((element) =>
  Promise.all(element.getAnimations({ subtree: true })
    .filter((move) => Number.isFinite(Number(move.effect?.getComputedTiming().endTime)))
    .map((move) => move.finished.catch(() => null))).then(() => undefined));

/**
 * Where an element stands: wholly in the window, on top at its middle (or `down` of the way from its top, for a tile
 * taller than a short screen's room between the band and the composer), its edges and its size.
 */
export async function standing(target: Locator, { down = 0.5 } = {}) {
  return target.evaluate((element, along) => {
    const box = element.getBoundingClientRect();
    const middle = document.elementFromPoint(box.left + box.width / 2, box.top + box.height * along);
    return {
      inView: box.left >= -0.5 && box.top >= -0.5 && box.right <= window.innerWidth + 0.5 && box.bottom <= window.innerHeight + 0.5,
      onTop: Boolean(middle && element.contains(middle)),
      under: middle && !element.contains(middle) ? `${middle.tagName.toLowerCase()}.${[...middle.classList].join(".")}` : "",
      left: Math.round(box.left), top: Math.round(box.top), right: Math.round(box.right), bottom: Math.round(box.bottom),
      width: Math.round(box.width), height: Math.round(box.height)
    };
  }, down);
}

/** Mercbot himself, the drawn thing that opens his menu (tappables.js "mercbot"): his face above his chat. */
export const mercbot = (page: Page, name = "Mercbot") => page.getByRole("button", { name: `${name}: you, your homes and what you can do here`, exact: true });
/** Mercbot's one menu, with his pocket (MercbotAmazingMenu.vue), once open: its tiles and pocket items are menu items. */
export const menuItem = (page: Page, name: string | RegExp) => page.getByRole("menuitem", { name, exact: typeof name === "string" })
  .or(page.getByRole("menuitemcheckbox", { name, exact: typeof name === "string" }));
/** A card in the chat (MercbotDialogFrame.vue as a card), or the dialog it is where cards have no place, by its title. */
export const card = (page: Page, title: string) => page.getByRole("region", { name: title, exact: true }).or(page.getByRole("dialog", { name: title, exact: true }));
