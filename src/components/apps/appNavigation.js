// An app's screens in the shell's navigation (D-167, D-168). Pure, for AppFrame and AppNavigation.
import { ME, evaluateFormula } from "@local/apps/shared";
import { navigationParts } from "./appLists.js";

/**
 * How each kind of move between an app's screens enters the browser's history: a button's `go` opens the next screen
 * as a page of its own, as do the More menu's Settings and the Settings page's screens, so the shell's trail (its Up)
 * and the browser's Back come back to the screen it left; the app's navigation (its bar or rail, Settings on the rail
 * included) moves between its destinations in place, so those moves never stack.
 */
export const MOVES = Object.freeze({ go: "push", navigation: "replace" });

/**
 * Whether a button's `go` returns to the screen the person came from (the night of 2 Dec 2026: finishing a quiz left
 * the lesson's Up going back into the quiz): its address is the trail's last page's, so the frame leaves the open
 * screen through JSKIT's `finish`, which replaces its entry and takes that page off the trail, rather than stacking
 * the screen it came from on top of it. A screen's params past the first are its address's query, so the trail's page
 * is the one the `go` names only when each of them is the same there too; the trail's page may carry more (a chat's
 * `in`, which the frame adds as it opens). `top` is the trail's last step, `resolve` the router's.
 * @param {{ path: string } | undefined} top
 * @param {import("vue-router").RouteLocationRaw} target
 * @param {(location: any) => { path: string, query: Record<string, any> }} resolve
 */
export function returnsToTop(top, target, resolve) {
  if (!top?.path) return false;
  const from = resolve(top.path);
  const to = resolve(target);
  return from.path === to.path && Object.entries(to.query).every(([name, value]) => String(from.query[name] ?? "") === String(value ?? ""));
}

/**
 * Whether a button's `go` steps through the screen on show (a quiz's next question, the next record): the same screen
 * with other params takes the open entry's place, so a quiz of ten questions leaves one page behind it, not ten, and
 * its Finish back to the lesson finds the lesson as the trail's last page.
 * @param {string} shown the screen on show
 * @param {string} screen the screen the `go` opens
 */
export function sameScreenStep(shown, screen) {
  return Boolean(shown) && shown === screen;
}

/**
 * The platform's Settings page (D-168), at /apps/<slug>/settings: never a definition's own screen (the save check
 * refuses one), it lists the screens the navigation marks `settings: true`.
 */
export const SETTINGS = "settings";

/**
 * The definition with only the navigation items for the person using it: an item's `showIf` works out from `me` alone
 * (their id, name and role in the home), and one that doesn't come out true, or has no `me` to read (a visitor), isn't
 * one of their destinations. Items with no showIf, as in every app saved before it, are everyone's. Each of the
 * navigation's answers below reads the definition this gives.
 * @param {any} definition
 * @param {{ id: string, name: string, role: string } | null} me
 */
export function navigationFor(definition, me) {
  const items = definition?.navigation?.items;
  if (!Array.isArray(items) || !items.some((item) => item?.showIf !== undefined)) return definition;
  const shows = (item) => {
    if (item?.showIf === undefined) return true;
    if (!me) return false;
    try {
      return evaluateFormula({ me: ME }, String(item.showIf), { me }) === true;
    } catch {
      return false;
    }
  };
  return { ...definition, navigation: { ...definition.navigation, items: items.filter(shows) } };
}

/** The navigation's everyday destinations and Settings screens of an app's definition. */
const partsOf = (definition) => navigationParts(Array.isArray(definition?.navigation?.items) ? definition.navigation.items : []);

/**
 * The main screens (D-168): the app's first screen and its everyday navigation's. On them the app's bar has its close
 * and a phone its bottom bar; Settings, its screens and every screen below them have the shell's Up instead.
 * @param {any} definition
 */
export function mainScreens(definition) {
  return new Set([definition?.home, ...partsOf(definition).everyday.map((item) => item?.screen)].filter((key) => typeof key === "string"));
}

/**
 * Whether a screen is below the top level: any screen but the main ones, Settings and its screens included. Its bar
 * shows its title after the shell's Up, rather than the app's close.
 * @param {any} definition
 * @param {string} screenKey
 */
export function belowTop(definition, screenKey) {
  return Boolean(screenKey) && !mainScreens(definition).has(screenKey);
}

/**
 * Which navigation the window shows (D-168): Material 3's navigation bar on a phone (`compact`), on the main screens
 * only, with two everyday destinations at least; wider, its navigation rail on every screen, with Settings as its last
 * destination, whenever it has two destinations or Settings to reach. Null for none.
 * @param {any} definition
 * @param {string} screenKey The screen on show.
 * @param {boolean} compact
 * @returns {"bar" | "rail" | null}
 */
export function navigationKind(definition, screenKey, compact) {
  const { everyday, settings } = partsOf(definition);
  if (compact) return everyday.length >= 2 && !belowTop(definition, screenKey) ? "bar" : null;
  return everyday.length >= 2 || settings.length > 0 ? "rail" : null;
}

/**
 * The destination a screen belongs to (D-168): a main screen in the navigation is its own; Settings and its screens
 * are Settings'. Below them it is the destination it was reached from, the nearest in JSKIT's trail of this app's
 * screens (`trail`, oldest first, null for a step outside the app, which ends the app's own), else the nearest along
 * its `parent` chain, else none.
 * @param {any} definition
 * @param {string} screenKey
 * @param {Array<string | null>} [trail]
 * @returns {string | null} A navigation item's screen, SETTINGS, or null.
 */
export function destinationOf(definition, screenKey, trail = []) {
  const { everyday, settings } = partsOf(definition);
  const main = new Set(everyday.map((item) => item.screen));
  const set = new Set(settings.map((item) => item.screen));
  const own = (key) => (main.has(key) ? key : key === SETTINGS || set.has(key) ? SETTINGS : null);
  if (own(screenKey)) return own(screenKey);
  for (let index = trail.length - 1; index >= 0 && trail[index] !== null; index -= 1) {
    if (own(trail[index])) return own(trail[index]);
  }
  const screens = definition?.screens || {};
  const seen = new Set([screenKey]);
  for (let key = screens[screenKey]?.parent; typeof key === "string" && !seen.has(key); key = screens[key]?.parent) {
    if (own(key)) return own(key);
    seen.add(key);
  }
  return null;
}

/**
 * The screen an address of the app at `base` (`/w/<home>/apps/<slug>`) shows: the first step after it, its first
 * screen's when there is none (""), and null for an address outside the app. A step that can't be decoded (a broken
 * escape the router kept as typed) is answered as it is, so it names no screen of the app rather than throwing.
 * @param {string} path
 * @param {string} base
 */
export function screenAt(path, base) {
  const bare = String(path || "").split(/[?#]/u)[0];
  if (bare === base) return "";
  if (!bare.startsWith(`${base}/`)) return null;
  const step = bare.slice(base.length + 1).split("/")[0];
  try {
    return decodeURIComponent(step);
  } catch {
    return step;
  }
}

/**
 * Where the shell's Up goes instead of the app's first screen (D-168), from a screen it reached with no trail (a link
 * opened afresh): from a Settings screen, to the Settings page. Null where the route's declared parent, the app's
 * first screen, is right.
 * @param {any} definition
 * @param {string} fromKey
 */
export function upInstead(definition, fromKey) {
  return partsOf(definition).settings.some((item) => item.screen === fromKey) ? SETTINGS : null;
}
