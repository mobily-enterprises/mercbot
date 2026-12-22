import { GateError } from "./validate.js";
import { PICTURE_MARK } from "./pictureTickets.js";
import { PHONE } from "./screenPictures.js";

// A draft screen drawn as a picture (D-334), for the route that answers a person its PNG (registerRoutes.js) and for a
// tryout that looks at it (app_try's look, trialLook.js) alike: the app's own draft page, opened by this server's
// browser on its own loopback address (screenPictures.js), signed in by a one-time ticket that carries the asking
// person's own cookies (pictureTickets.js).

/**
 * The loopback address a server's own browser reaches it at, or null when it listens on none (a Unix socket, D-268).
 * @param {import("node:http").Server} server the server, listening
 */
function loopbackOrigin(server) {
  const address = server.address();
  if (!address || typeof address === "string") return null;
  if (["0.0.0.0", "127.0.0.1"].includes(address.address)) return `http://127.0.0.1:${address.port}`;
  if (["::", "::1"].includes(address.address)) return `http://[::1]:${address.port}`;
  return null;
}

/**
 * A draft screen's address in its app, as the app's page reads it (appRuntime.js screenLocation): the first of its params
 * in the path, the others in the query.
 */
function draftScreenAddress(home, slug, screen, params) {
  const names = Object.keys(screen.definition?.params || {});
  const first = names[0] && params[names[0]] ? `/${encodeURIComponent(params[names[0]])}` : "";
  const path = `/w/${encodeURIComponent(home)}/apps/${encodeURIComponent(slug)}/${encodeURIComponent(screen.key)}${first}`;
  const query = names.slice(1).filter((name) => params[name]).map((name) => [name, String(params[name])]);
  return { path, query };
}

/**
 * A screen of an app's draft as a PNG `width` pixels wide, its home screen unless `screen` names one: refused when the
 * app has no draft or no such screen, when no sign-in is given for its page, and as the server's pictures refuse.
 * @param {{ apps: { get: Function }, screenPictures: { draw: Function, tickets: { issue: Function } }, server: import("node:http").Server }} drawing
 * @param {{ options: object }} ctx whoever asks, as the data gate knows them
 * @param {{ home?: string, slug: string, screen?: string, params?: Record<string, string | number>, width?: number, cookie?: string }} ask
 *   `home` the home's slug, and `cookie` the asking person's own cookies, which the page signs in with
 * @returns {Promise<Buffer>}
 */
export async function drawDraftScreen({ apps, screenPictures, server }, ctx, { home, slug, screen: asked = "", params = {}, width = PHONE.width, cookie = "" }) {
  const { app, version, definition } = await apps.get(slug, { version: "draft", botNames: false }, ctx.options);
  if (!version?.draft) throw new GateError(409, "This app has no draft to picture: save a draft first.", { code: "apps_draft_missing" });
  const key = asked || definition?.home;
  const screen = definition?.screens?.[key];
  if (!screen) {
    const screens = Object.keys(definition?.screens || {}).join(", ");
    throw new GateError(404, `No screen "${key}". Screens: ${screens}.`, { code: "apps_screen_not_found" });
  }
  // The page reads the draft as someone signed in, with that person's own cookies: a bot's tryout has none to give it,
  // and the server has no sign-in of its own to make for the person, so a bot's look isn't drawn.
  if (!cookie || !home) {
    throw new GateError(503, "This server can't sign a screen's page in for a bot's tryout, so it has no picture of it.", { code: "apps_picture_signin" });
  }
  const origin = loopbackOrigin(server);
  if (!origin) throw new GateError(503, "This server can't draw screens: it listens on no loopback address.", { code: "apps_picture_unavailable" });
  const { path, query } = draftScreenAddress(home, app.slug, { key, definition: screen }, params);
  const page = new URL(path, origin).pathname;
  const ticket = screenPictures.tickets.issue({ cookie, path: page, draft: version.id });
  const search = new URLSearchParams([...query, ["version", "draft"], ["in", PICTURE_MARK], ["draft", version.id], ["ticket", ticket]]);
  return screenPictures.draw({ url: `${origin}${path}?${search}`, width });
}
