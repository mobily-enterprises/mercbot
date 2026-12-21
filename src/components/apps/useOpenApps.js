import { effectScope, reactive, shallowRef, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";

// The apps a person keeps open (D-185, D-202), per home on each device: in the order they were opened (the bar at the
// foot of the page), the one on show on its own screen (`active`), the one a computer keeps beside the chats
// (`beside`), and each one's last screen, so it reopens there. Each open app is in one place: on show, beside the chats,
// or only in the bar. At most OPEN_MOST are kept; the LIVE_MOST used last keep their page loaded (their frame), the rest
// reopen from their last screen when shown.
export const OPEN_MOST = 8;
export const LIVE_MOST = 4;
const KEY = (home) => `mercbot.openApps.${home}`;

/** A fresh state: no app open. */
export const noApps = () => ({ apps: [], active: "", beside: "" });

/** `app` opened (or shown again) at `path`, or at its last screen: it becomes the one on show, on its own screen. */
export function opened(state, app, now, path = "") {
  const known = state.apps.find((each) => each.slug === app.slug);
  // Only a screen inside the app is kept (D-202).
  const named = Boolean(path) && insideApp(app.slug, path);
  const entry = {
    slug: app.slug,
    name: app.name || known?.name || app.slug,
    icon: app.icon || known?.icon || "",
    color: app.color || known?.color || "",
    picture: app.picture || known?.picture || "",
    path: named ? path : known?.path || `/apps/${app.slug}`,
    // When it was last opened at a screen named (a draft's Preview, a page's doorway): its frame goes there, loaded or not.
    asked: named ? now : known?.asked || 0,
    usedAt: now
  };
  let apps = known ? state.apps.map((each) => (each.slug === app.slug ? entry : each)) : [...state.apps, entry];
  // Past the most kept, the one used longest ago goes.
  while (apps.length > OPEN_MOST) {
    const oldest = apps.reduce((first, each) => (each.usedAt < first.usedAt ? each : first));
    apps = apps.filter((each) => each !== oldest);
  }
  const beside = state.beside && state.beside !== app.slug && apps.some((each) => each.slug === state.beside) ? state.beside : "";
  return { apps, active: app.slug, beside };
}

/** `slug` closed: gone from the list, and from its screen or beside the chats when it was there. */
export const closed = (state, slug) => ({
  apps: state.apps.filter((each) => each.slug !== slug),
  active: state.active === slug ? "" : state.active,
  beside: state.beside === slug ? "" : state.beside || ""
});

/** `slug` kept beside the chats (a computer's, one at a time: another there goes back to the bar), off its own screen. */
export const besideChats = (state, slug) => (state.apps.some((each) => each.slug === slug)
  ? { ...state, active: state.active === slug ? "" : state.active, beside: slug }
  : state);

/** The app beside the chats back in the bar, still open. */
export const backToBar = (state) => ({ ...state, beside: "" });

/**
 * Only the open apps the home still has (`read`, its apps and views, as read from `since`): one removed, or never the
 * home's, goes. One opened or shown at `since` or later stays, as it may be newer than the read (made while it ran).
 * Each one read wears the name, icon, colour and picture it was read with (bug 61), a blank one too (a picture taken
 * away), keeping its place, its screen and its uses.
 */
export function knownOnly(state, read, since = Infinity) {
  const known = new Map(read.map((app) => [app.slug, app]));
  const apps = state.apps.flatMap((each) => {
    const app = known.get(each.slug);
    if (!app) return each.usedAt >= since ? [each] : [];
    return [{ ...each, name: app.name || app.slug, icon: app.icon || "", color: app.color || "", picture: app.picture || "" }];
  });
  const kept = new Set(apps.map((each) => each.slug));
  return {
    apps,
    active: kept.has(state.active) ? state.active : "",
    beside: kept.has(state.beside) ? state.beside : ""
  };
}

/** Where the bar's focus goes when `slug` closes: the next open app, else the one before, else "" (the chats). */
export function neighbourOf(apps, slug) {
  const at = apps.findIndex((each) => each.slug === slug);
  return apps[at + 1]?.slug || apps[at - 1]?.slug || "";
}

/** `slug` on show again on its own screen (now its last use; no longer beside the chats), or the chats when "". */
export function shown(state, slug, now) {
  if (!slug) return { ...state, active: "" };
  if (!state.apps.some((each) => each.slug === slug)) return state;
  return {
    apps: state.apps.map((each) => (each.slug === slug ? { ...each, usedAt: now } : each)),
    active: slug,
    beside: state.beside === slug ? "" : state.beside || ""
  };
}

// A screen of app `slug` (a slug as the server makes them): its own address, or a path below it, with nothing a URL
// would read as another place: no backslash (a slash to a URL) and no dot segment, written or percent-encoded (a step up
// the address, which the browser takes). Its frame's address is this path, so nothing else is ever kept (D-202).
const SLUG = /^[a-z0-9][a-z0-9-]*$/u;
const DOT_SEGMENT = /(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/iu;
function insideApp(slug, path) {
  const base = `/apps/${slug}`;
  if (typeof slug !== "string" || !SLUG.test(slug) || typeof path !== "string" || path.includes("\\") || !path.startsWith(base)) return false;
  if (DOT_SEGMENT.test(path.split(/[?#]/u)[0])) return false;
  return path === base || /^[/?#]/u.test(path.slice(base.length));
}

/** `slug`'s screen now `path` (kept only when it's a path inside that app), and its name, icon and colour when told them. */
export function told(state, slug, change) {
  const { path, ...rest } = change;
  const kept = { ...Object.fromEntries(Object.entries(rest).filter(([, value]) => value)), ...(path && insideApp(slug, path) ? { path } : {}) };
  return { ...state, apps: state.apps.map((each) => (each.slug === slug ? { ...each, ...kept } : each)) };
}

/** The slugs whose page stays loaded: the LIVE_MOST used last. */
export const liveSlugs = (state) => new Set([...state.apps].sort((a, b) => b.usedAt - a.usedAt).slice(0, LIVE_MOST).map((each) => each.slug));

/**
 * `app` pressed, about to open at `path` (Speed pass): the entry `opened` would make for it at `now`, whose frame can
 * start loading before the click, or null when its page is already loaded.
 */
export function pressed(state, app, now, path = "") {
  if (liveSlugs(state).has(app.slug)) return null;
  return opened(state, app, now, path).apps.find((each) => each.slug === app.slug) || null;
}

/** A press that isn't a click within this long (held, or let go elsewhere) lets its frame go. */
export const PRESS_MS = 1000;

/** A home's open apps as this device kept them, or none (nothing kept, private browsing, or what's kept isn't a list). */
export function readOpenApps(home, storage = globalThis.localStorage) {
  try {
    const kept = JSON.parse(storage?.getItem(KEY(home)) || "null");
    if (!kept || !Array.isArray(kept.apps)) return noApps();
    // Only a screen inside its app: the path is the app's frame's address.
    const apps = kept.apps.filter((each) => each && insideApp(each.slug, each.path)).slice(0, OPEN_MOST);
    const known = (slug) => apps.some((each) => each.slug === slug);
    return { apps, active: known(kept.active) ? kept.active : "", beside: known(kept.beside) && kept.beside !== kept.active ? kept.beside : "" };
  } catch {
    return noApps();
  }
}

function writeOpenApps(home, state, storage = globalThis.localStorage) {
  try {
    storage?.setItem(KEY(home), JSON.stringify(state));
  } catch {
    // Storage unavailable: the open apps last as long as the page.
  }
}

// readable-check: allow module-state - shared resource: the home's open apps, which the shell's panel or bar shows and the sidebar, an app's menu and BotApp Center open into
const homes = new Map();
// readable-check: allow module-state - shared resource: the app pressed in the home's sidebar or bar, whose frame the bar starts before the click
const presses = new Map();

/**
 * A home's open apps on this device, shared by everything that shows or opens them: `state` ({ apps, active, beside })
 * and `open`, `close`, `show`, `hide`, `beside` (keep one beside the chats), `back` (to the bar), `at` (a screen or a
 * title an app told), `keepKnown` (the home's apps as read, with their look), and `live()`. `press` (app, path) as a
 * row or the bar's button is pressed, before its click opens or shows it, and `letGo` (slug) when that press won't be a
 * click (the browser took it for a scroll): `pressing` is the app pressed, as it will open, whose frame the bar starts
 * then, so its page loads during the press (Speed pass); the click opens it at the press's moment, so it is that same
 * frame. A press that isn't a click within PRESS_MS lets it go: no frame stays for an app that wasn't opened.
 * @param {string} home the home's slug
 */
export function useOpenApps(home) {
  if (!homes.has(home)) {
    const state = reactive(readOpenApps(home));
    // Kept for as long as the page, not as long as the screen that first asked (the sidebar closes on an app's page).
    effectScope(true).run(() => watch(state, () => writeOpenApps(home, state), { deep: true }));
    homes.set(home, state);
    presses.set(home, { pressing: shallowRef(null), timer: null });
  }
  const state = homes.get(home);
  const press = presses.get(home);
  const set = (next) => Object.assign(state, next);
  const release = () => {
    clearTimeout(press.timer);
    press.pressing.value = null;
  };
  // The moment the app was pressed, when this is the press's own opening: its frame's, so the click keeps it.
  const pressedAt = (slug, path) => {
    const now = press.pressing.value;
    release();
    return now && now.app.slug === slug && now.path === path ? now.at : Date.now();
  };
  return {
    state,
    pressing: press.pressing,
    press: (app, path = "") => {
      const at = Date.now();
      const entry = pressed(state, app, at, path);
      release();
      if (!entry) return;
      press.pressing.value = { app: entry, path, at };
      press.timer = setTimeout(release, PRESS_MS);
    },
    letGo: (slug) => press.pressing.value?.app.slug === slug && release(),
    open: (app, path = "") => set(opened(state, app, pressedAt(app.slug, path), path)),
    close: (slug) => set(closed(state, slug)),
    show: (slug) => set(shown(state, slug, pressedAt(slug, ""))),
    hide: () => set(shown(state, "", Date.now())),
    beside: (slug) => set(besideChats(state, slug)),
    back: () => set(backToBar(state)),
    at: (slug, change) => set(told(state, slug, change)),
    // The home's apps as read from `since` (their rows): the bar keeps only those, as they are now, and any opened since.
    keepKnown: (read, since) => set(knownOnly(state, read, since)),
    live: () => liveSlugs(state)
  };
}

/**
 * Whether a click on a link to an app (an BotApp Center tile) opens it here, the one way: not when a control inside took
 * the click (the tile's menu), nor when it asks the browser for another tab or window, which opens the app's address.
 * @param {MouseEvent} event
 */
export const opensInPlace = (event) => !event.defaultPrevented && event.button === 0 &&
  !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;

/**
 * The one way to open an app (D-202): wherever it's opened from (the sidebar, BotApp Center, a chat's card, Settings), it
 * goes on show on its own screen, its icon in the bar at the foot of the home's page, at `path` (a screen inside it,
 * such as its draft) or its last screen; the home's page comes up when this isn't it.
 */
export function useOpenApp() {
  const route = useRoute();
  const router = useRouter();
  const paths = usePaths();
  // Resolves once the app's screen is shown: at once beside the chats, else when the chats' page is.
  return function openApp(app, path = "") {
    useOpenApps(String(route.params.workspaceSlug || "")).open(app, path);
    const home = paths.page("/");
    if (route.path !== home && route.path !== home.replace(/\/$/u, "")) return router.push(home);
    return undefined;
  };
}

