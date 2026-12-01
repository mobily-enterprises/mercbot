import { effectScope, reactive, watch } from "vue";

// The apps a person keeps open beside the chats or over them (D-185), per home on each device: in the order they were
// opened (the computer's tabs, the phone's bar), the one on show, and each one's last screen, so it reopens there.
// At most OPEN_MOST are kept; the LIVE_MOST used last keep their page loaded (their frame), the rest reopen from their
// last screen when shown.
export const OPEN_MOST = 8;
export const LIVE_MOST = 4;
const KEY = (home) => `mercbot.openApps.${home}`;

/** A fresh state: no app open. */
export const noApps = () => ({ apps: [], active: "" });

/** `app` opened (or shown again) at `path`, or at its last screen: it becomes the one on show. */
export function opened(state, app, now, path = "") {
  const known = state.apps.find((each) => each.slug === app.slug);
  const entry = {
    slug: app.slug,
    name: app.name || known?.name || app.slug,
    icon: app.icon || known?.icon || "",
    color: app.color || known?.color || "",
    picture: app.picture || known?.picture || "",
    path: path || known?.path || `/apps/${app.slug}`,
    usedAt: now
  };
  let apps = known ? state.apps.map((each) => (each.slug === app.slug ? entry : each)) : [...state.apps, entry];
  // Past the most kept, the one used longest ago goes.
  while (apps.length > OPEN_MOST) {
    const oldest = apps.reduce((first, each) => (each.usedAt < first.usedAt ? each : first));
    apps = apps.filter((each) => each !== oldest);
  }
  return { apps, active: app.slug };
}

/** `slug` closed: gone from the list, and nothing on show when it was. */
export const closed = (state, slug) => ({ apps: state.apps.filter((each) => each.slug !== slug), active: state.active === slug ? "" : state.active });

/** `slug` on show again (now its last use), or the chats when "". */
export const shown = (state, slug, now) => (slug
  ? { apps: state.apps.map((each) => (each.slug === slug ? { ...each, usedAt: now } : each)), active: state.apps.some((each) => each.slug === slug) ? slug : state.active }
  : { ...state, active: "" });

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
    return { apps, active: apps.some((each) => each.slug === kept.active) ? kept.active : "" };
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
 * A home's open apps on this device, shared by everything that shows or opens them: `state` ({ apps, active }) and
 * `open`, `close`, `show`, `hide`, `at` (a screen or a title an app told), and `live()`.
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
    at: (slug, change) => set(told(state, slug, change)),
    live: () => liveSlugs(state)
  };
}
