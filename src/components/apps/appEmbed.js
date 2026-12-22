// An app kept open (D-185, D-202): the same app page, loaded with `?in=panel` in a frame of the home's own page, on
// its own screen above the bar (`&on=layer`) or beside the chats on a computer. It tells the page around it what it is
// and where it is with small messages, and its close button closes it there rather than leaving for BotApp Center.

const SOURCE = "mercbot-app";
/** The home's page's own messages to an app's frame: whether it shows (`shown`), so a hidden one reads nothing. */
const PAGE_SOURCE = "mercbot-page";

const inFrame = (view) => {
  try {
    return view.self !== view.top;
  } catch {
    return true;
  }
};

/** Where an app kept open shows in the home's page: on its own screen above the bar, or on amazing mode's stage. */
const PLACES = new Set(["layer", "stage"]);

/**
 * Where this app page runs: "panel" in a frame of the home's page, "" as a page of its own (its address visited). `on`
 * is "layer" on its own screen above the bar, "stage" on amazing mode's stage, "" beside the chats.
 * @param {{ search: string, view?: Window }} where
 */
export function embedMode({ search, view = globalThis.window }) {
  const query = new URLSearchParams(search);
  if (query.get("in") === "panel" && view && inFrame(view)) return { mode: "panel", on: PLACES.has(query.get("on")) ? query.get("on") : "" };
  return { mode: "", on: "" };
}

// JSKIT's environment banner ("Test", "Development"), which the shell puts on every page it boots: its element's id.
const ENVIRONMENT_BANNER_ID = "jskit-app-environment-banner";

/**
 * An app in a frame of the home's page (`mode` "panel") shows no environment banner of its own: the page around it shows
 * one already, so an open app had two. A page of its own keeps it.
 * @param {string} mode embedMode's
 * @param {{ getElementById: (id: string) => { remove: () => void } | null } | undefined} [documentObject]
 */
export function withoutFramedBanner(mode, documentObject = globalThis.document) {
  if (mode === "panel") documentObject?.getElementById(ENVIRONMENT_BANNER_ID)?.remove();
}

/** The address an embedded app keeps: its path with its query, the `in` and `on` of its embedding left out. */
export function keptPath(path, query) {
  const kept = Object.entries(query || {}).filter(([key, value]) => key !== "in" && key !== "on" && value !== undefined && value !== null);
  const search = new URLSearchParams(kept.flatMap(([key, value]) => (Array.isArray(value) ? value.map((each) => [key, String(each)]) : [[key, String(value)]])));
  return search.size ? `${path}?${search}` : path;
}

/** The same address with this embedding's own `in` (and `on`) added. */
export function embeddedAddress(address, mode, on = "") {
  const [path, query = ""] = String(address).split("?");
  const search = new URLSearchParams(query);
  search.set("in", mode);
  if (on) search.set("on", on);
  else search.delete("on");
  return `${path}?${search}`;
}

/**
 * Tells the page around an embedded app something, to its own origin only: `{ action: "close" | "at" | "title" | "go" |
 * "version" | "stale", ... }`: "version" the live version it loaded (`liveVersionId`, null for a draft's preview), and
 * "stale" that it is hidden behind a version since replaced, with nothing typed, so the page can let it go (D-202,
 * 2026-12-07). Answers whether there was one to tell.
 */
export function tellParent(message, view = globalThis.window) {
  if (!view?.parent || view.parent === view) return false;
  view.parent.postMessage({ source: SOURCE, ...message }, view.location.origin);
  return true;
}

/**
 * A path inside Mercbot an app asked the page around it to go to ("go"), or "" for anything else: another site's
 * address (`//host`), and any backslash, which a URL reads as a slash (`/\\host` is `//host`).
 */
export const pathToGo = (path) => (typeof path === "string" && path.startsWith("/") && !path.startsWith("//") && !path.includes("\\") ? path : "");

/**
 * The home's page hears its embedded apps: only messages from its own origin, from one of `frames()` (each embedded
 * app's frame, by its slug), shaped as an app's message. Answers a function that stops listening.
 * @param {(message: object, slug: string) => void} handler
 * @param {() => Map<string, Window | null>} frames each embedded app's frame window, by slug
 * @param {Window} [view]
 */
export function listenToApps(handler, frames, view = globalThis.window) {
  const hear = (event) => {
    if (event.origin !== view.location.origin || event.data?.source !== SOURCE) return;
    const slug = [...frames()].find(([, frame]) => frame && frame === event.source)?.[0];
    if (!slug || !["close", "at", "title", "go", "ready", "version", "stale"].includes(event.data.action)) return;
    handler(event.data, slug);
  };
  view.addEventListener("message", hear);
  return () => view.removeEventListener("message", hear);
}

/**
 * Tells an app's frame whether it shows (kept open but hidden behind another app, or the chats), to its own origin only.
 * @param {Window | null} frame
 * @param {boolean} shown
 * @param {Window} [view]
 */
export function tellFrame(frame, shown, view = globalThis.window) {
  frame?.postMessage({ source: PAGE_SOURCE, action: "shown", shown: Boolean(shown) }, view.location.origin);
}

/**
 * Tells an app's frame that its app has a new live version, `liveVersionId` (D-202, 2026-12-07), to its own origin only.
 * @param {Window | null} frame
 * @param {string} liveVersionId
 * @param {Window} [view]
 */
export function tellNewVersion(frame, liveVersionId, view = globalThis.window) {
  frame?.postMessage({ source: PAGE_SOURCE, action: "updated", liveVersionId }, view.location.origin);
}

/**
 * An embedded app hears from the page around it that its app has a new live version: `onNewVersion(liveVersionId)`,
 * only from its own parent and origin. Answers a function that stops listening.
 * @param {(liveVersionId: string) => void} onNewVersion
 * @param {Window} [view]
 */
export function followNewVersions(onNewVersion, view = globalThis.window) {
  const hear = (event) => {
    if (event.origin !== view.location.origin || event.source !== view.parent || event.data?.source !== PAGE_SOURCE) return;
    if (event.data.action === "updated" && event.data.liveVersionId) onNewVersion(String(event.data.liveVersionId));
  };
  view.addEventListener("message", hear);
  return () => view.removeEventListener("message", hear);
}

/**
 * An embedded app hears from the page around it whether it shows: `onShown(shown)` for each word, only from its own
 * parent and origin. It says it's ready first (`ready`), so the page tells it at once, whenever it starts. Answers a
 * function that stops listening.
 * @param {(shown: boolean) => void} onShown
 * @param {Window} [view]
 */
export function followShown(onShown, view = globalThis.window) {
  const hear = (event) => {
    if (event.origin !== view.location.origin || event.source !== view.parent || event.data?.source !== PAGE_SOURCE) return;
    if (event.data.action === "shown") onShown(event.data.shown !== false);
  };
  view.addEventListener("message", hear);
  tellParent({ action: "ready" }, view);
  return () => view.removeEventListener("message", hear);
}

const NOTICE_KEY = (slug) => `mercbot.appNotice.${slug}`;

/**
 * A note for an app's next load, such as a template's draft just installed (D-202: it opens in the bar, in a frame, so
 * the note waits in this tab's session storage rather than travelling with the page). `{ text, color? }`.
 */
export function leaveNotice(slug, notice, storage = globalThis.sessionStorage) {
  try {
    storage?.setItem(NOTICE_KEY(slug), JSON.stringify(notice));
  } catch {
    // Storage unavailable: the app opens without the note.
  }
}

/** The note left for app `slug`, taken (so it shows once), or null. */
export function takeNotice(slug, storage = globalThis.sessionStorage) {
  try {
    const kept = JSON.parse(storage?.getItem(NOTICE_KEY(slug)) || "null");
    storage?.removeItem(NOTICE_KEY(slug));
    return kept && typeof kept.text === "string" ? kept : null;
  } catch {
    return null;
  }
}

