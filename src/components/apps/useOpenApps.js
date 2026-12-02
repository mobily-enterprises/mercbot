import { effectScope, reactive, watch } from "vue";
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
  const entry = {
    slug: app.slug,
    name: app.name || known?.name || app.slug,
    icon: app.icon || known?.icon || "",
    color: app.color || known?.color || "",
    picture: app.picture || known?.picture || "",
    path: path || known?.path || `/apps/${app.slug}`,
    // When it was last opened at a screen named (a draft's Preview, a page's doorway): its frame goes there, loaded or not.
    asked: path ? now : known?.asked || 0,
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

// A screen of app `slug`: its own address, or a path below it, with nothing a URL would read as another place.
function insideApp(slug, path) {
  const base = `/apps/${slug}`;
  if (typeof path !== "string" || path.includes("\\") || !path.startsWith(base)) return false;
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

/** A home's open apps as this device kept them, or none (nothing kept, private browsing, or what's kept isn't a list). */
export function readOpenApps(home, storage = globalThis.localStorage) {
  try {
    const kept = JSON.parse(storage?.getItem(KEY(home)) || "null");
    if (!kept || !Array.isArray(kept.apps)) return noApps();
    const apps = kept.apps.filter((each) => each && typeof each.slug === "string" && typeof each.path === "string").slice(0, OPEN_MOST);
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

// readable-check: allow module-state - shared resource: the home's open apps, which the shell's panel or bar shows and the sidebar, an app's menu and App Center open into
const homes = new Map();

/**
 * A home's open apps on this device, shared by everything that shows or opens them: `state` ({ apps, active, beside })
 * and `open`, `close`, `show`, `hide`, `beside` (keep one beside the chats), `back` (to the bar), `at` (a screen or a
 * title an app told), and `live()`.
 * @param {string} home the home's slug
 */
export function useOpenApps(home) {
  if (!homes.has(home)) {
    const state = reactive(readOpenApps(home));
    // Kept for as long as the page, not as long as the screen that first asked (the sidebar closes on an app's page).
    effectScope(true).run(() => watch(state, () => writeOpenApps(home, state), { deep: true }));
    homes.set(home, state);
  }
  const state = homes.get(home);
  const set = (next) => Object.assign(state, next);
  return {
    state,
    open: (app, path = "") => set(opened(state, app, Date.now(), path)),
    close: (slug) => set(closed(state, slug)),
    show: (slug) => set(shown(state, slug, Date.now())),
    hide: () => set(shown(state, "", Date.now())),
    beside: (slug) => set(besideChats(state, slug)),
    back: () => set(backToBar(state)),
    at: (slug, change) => set(told(state, slug, change)),
    live: () => liveSlugs(state)
  };
}

/**
 * The one way to open an app (D-202): wherever it's opened from (the sidebar, App Center, a chat's card, Settings), it
 * goes on show on its own screen, its icon in the bar at the foot of the home's page, at `path` (a screen inside it,
 * such as its draft) or its last screen; the home's page comes up when this isn't it.
 */
export function useOpenApp() {
  const route = useRoute();
  const router = useRouter();
  const paths = usePaths();
  return function openApp(app, path = "") {
    useOpenApps(String(route.params.workspaceSlug || "")).open(app, path);
    const home = paths.page("/");
    if (route.path !== home && route.path !== home.replace(/\/$/u, "")) router.push(home);
  };
}

