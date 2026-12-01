// An app kept open beside the chats or over them (D-185): the same app page, loaded with `?in=panel` in a frame of the
// home's own page (the computer's panel, the phone's layer), or with `?in=window` in a browser window of its own. It
// tells the page around it what it is and where it is with small messages, and its close button closes it there rather
// than leaving for App Center.

export const SOURCE = "mercbot-app";
export const WINDOW_PREFIX = "mercbot-app-";

const inFrame = (view) => {
  try {
    return view.self !== view.top;
  } catch {
    return true;
  }
};

/**
 * Where this app page runs: "panel" in a frame of the home's page, "window" in a browser window of its own, "" as a
 * page as before. `on` is "phone" when the page around it is the phone's layer.
 * @param {{ search: string, view?: Window }} where
 */
export function embedMode({ search, view = globalThis.window }) {
  const query = new URLSearchParams(search);
  const asked = query.get("in");
  if (asked === "panel" && view && inFrame(view)) return { mode: "panel", on: query.get("on") === "phone" ? "phone" : "computer" };
  if (asked === "window" && view && !inFrame(view)) return { mode: "window", on: "computer" };
  return { mode: "", on: "" };
}

/** The address an embedded app keeps: its path with its query, the `in` and `on` of its embedding left out. */
export function keptPath(path, query) {
  const kept = Object.entries(query || {}).filter(([key, value]) => key !== "in" && key !== "on" && value !== undefined && value !== null);
  const search = new URLSearchParams(kept.flatMap(([key, value]) => (Array.isArray(value) ? value.map((each) => [key, String(each)]) : [[key, String(value)]])));
  return search.size ? `${path}?${search}` : path;
}

/** The same address with this embedding's own `in` (and `on`) added, for a panel or a window. */
export function embeddedAddress(address, mode, on = "") {
  const [path, query = ""] = String(address).split("?");
  const search = new URLSearchParams(query);
  search.set("in", mode);
  if (on) search.set("on", on);
  else search.delete("on");
  return `${path}?${search}`;
}

/**
 * Tells the page around an embedded app something, to its own origin only: `{ action: "close" | "at" | "title" | "go",
 * ... }`. A window of its own tells the page that opened it, while it's still open. Answers whether there was one to tell.
 */
export function tellParent(message, view = globalThis.window) {
  const around = view?.parent && view.parent !== view ? view.parent : view?.opener;
  if (!around || around.closed) return false;
  around.postMessage({ source: SOURCE, ...message }, view.location.origin);
  return true;
}

/**
 * A path inside Mercbot an app asked the page around it to go to ("go"), or "" for anything else: another site's
 * address (`//host`), and any backslash, which a URL reads as a slash (`/\\host` is `//host`).
 */
export const pathToGo = (path) => (typeof path === "string" && path.startsWith("/") && !path.startsWith("//") && !path.includes("\\") ? path : "");

/**
 * The home's page hears its embedded apps: only messages from its own origin, from one of `frames()` (each embedded
 * app's frame, by its slug), shaped as an app's message. With no `frames`, it hears the apps in windows of their own
 * instead, by their windows' names. Answers a function that stops listening.
 * @param {(message: object, slug: string) => void} handler
 * @param {() => Map<string, Window | null>} frames each embedded app's frame window, by slug
 * @param {Window} [view]
 */
export function listenToApps(handler, frames = null, view = globalThis.window) {
  const hear = (event) => {
    if (event.origin !== view.location.origin || event.data?.source !== SOURCE) return;
    const slug = frames ? [...frames()].find(([, frame]) => frame && frame === event.source)?.[0] : windowSlug(event.source);
    if (!slug || !["close", "at", "title", "go"].includes(event.data.action)) return;
    handler(event.data, slug);
  };
  view.addEventListener("message", hear);
  return () => view.removeEventListener("message", hear);
}

function windowSlug(source) {
  try {
    const name = String(source?.name || "");
    return name.startsWith(WINDOW_PREFIX) ? name.slice(WINDOW_PREFIX.length) : "";
  } catch {
    return "";
  }
}

/**
 * The home's page hears its apps' windows of their own: a place in Mercbot outside the app (Ask Builder's chat, a link
 * to a chat) that a window goes to opens here, whatever page this is, and this window comes to the front. Answers a
 * function that stops listening.
 * @param {(path: string) => void} go opens a path inside Mercbot (the router's push)
 * @param {Window} [view]
 */
export function followAppWindows(go, view = globalThis.window) {
  return listenToApps((message) => {
    const path = message.action === "go" ? pathToGo(message.path) : "";
    if (!path) return;
    view.focus();
    go(path);
  }, null, view);
}

/** Opens an app in a browser window of its own, one per app (a second Open reaches the same window). */
export function openAppWindow(address, slug, view = globalThis.window) {
  return view.open(embeddedAddress(address, "window"), `${WINDOW_PREFIX}${slug}`, "popup,width=480,height=820");
}
