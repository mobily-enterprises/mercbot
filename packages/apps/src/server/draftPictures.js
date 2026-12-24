import { passedOn } from "@jskit-ai/resource-runtime/server";
import { homeIdOf } from "./callOptions.js";
import { GateError } from "./validate.js";
import { PICTURE_MARK } from "./pictureTickets.js";
import { PHONE } from "./screenPictures.js";

// A draft screen drawn as a picture (D-334), for the route that answers a person its PNG (registerRoutes.js) and for a
// tryout that looks at it (app_try's look, trialLook.js) alike: the app's own draft page, opened by this server's
// browser on its own loopback address (screenPictures.js), its page opened by a one-time ticket (pictureTickets.js). A
// person asking signs it in with their own cookies, which the ticket carries; a Builder's turn has none, so its look is
// signed in as the person the Builder works for, by a one-off session of the server's sign-in made for that one picture
// and ended as soon as it is drawn or fails.

/** Why a Builder's one-off session is made, as its sign-in event records it. */
const ONE_OFF_PURPOSE = "screen-picture";
/**
 * How long a one-off session lasts: a picture's wait for the two before it (PICTURE_MS each, screenPictures.js) and its
 * own drawing fit in it.
 */
const ONE_OFF_SECONDS = 60;
const NO_SIGN_IN = "This server can't sign a screen's page in for a bot's tryout, so it has no picture of it.";
const NOT_SIGNED_IN = "The person this tryout is for couldn't be signed in to the screen's page, so it has no picture.";

/**
 * The loopback address a server's own browser reaches it at, or null when it listens on none (a Unix socket, D-268) or
 * there is no server (a command or an evaluation run).
 * @param {import("node:http").Server | undefined} server the server, listening
 */
function loopbackOrigin(server) {
  const address = server?.address();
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

/** A cookie of the sign-in's as the picture's browser takes it, for its loopback address: its SameSite capitalised. */
const browserCookie = (cookie) => ({
  ...cookie,
  sameSite: String(cookie.sameSite || "lax").replace(/^./u, (first) => first.toUpperCase())
});

/**
 * The person a Builder's turn works for signed in for one picture of their home's screen: the home's slug, the cookies
 * the picture's browser carries and `end()`, which revokes them. Refused in words when the server has no one-off
 * sign-in, when others can open the turn's chat (the picture shows what the person sees, which the chat's other readers
 * may not, D-112), and when the person can't be signed in.
 * @param {{ authService: { oneOffSession?: Function }, profiles: { findById: Function }, workspaces: { findById: Function },
 *   pageCookies: () => object[] } | null} signIns
 * @param {{ options: object, chatReaders?: () => Promise<Array<{ person: string }> | null> }} ctx the Builder's gate context
 * @param {string} person the id of the person whose turn it is, from the turn itself
 */
async function signInFor(signIns, ctx, person) {
  if (!signIns?.authService?.oneOffSession) throw new GateError(503, NO_SIGN_IN, { code: "apps_picture_signin" });
  // Who can open the chat, when it can't be told (null, or a context that can't ask), is never taken as the person
  // alone (D-112), and nor is no one.
  const readers = typeof ctx.chatReaders === "function" ? await ctx.chatReaders() : null;
  if (!Array.isArray(readers) || !readers.length || readers.some((reader) => String(reader.person) !== String(person))) {
    throw new GateError(403, "A screen is drawn as the person you work for sees it, which others in this chat may not see: " +
      "its picture is drawn only in a chat they alone can open.", { code: "apps_picture_shared_chat" });
  }
  const options = passedOn(ctx.options);
  const profile = await signIns.profiles.findById(String(person), options);
  const account = String(profile?.authProviderUserSid || "");
  if (!account) throw new GateError(503, NOT_SIGNED_IN, { code: "apps_picture_signin" });
  const home = await signIns.workspaces.findById(homeIdOf(ctx.options), options);
  let session;
  try {
    session = await signIns.authService.oneOffSession({ userId: account, purpose: ONE_OFF_PURPOSE, ttlSeconds: ONE_OFF_SECONDS });
  } catch (error) {
    if (!Number.isInteger(error?.statusCode)) console.error("A tryout's sign-in for its picture failed:", error);
    throw new GateError(503, NOT_SIGNED_IN, { code: "apps_picture_signin" });
  }
  // A server whose pages also ask for cookies of its own (a person's own copy's key, D-81) adds them.
  const cookies = [...session.cookies, ...signIns.pageCookies()].map(browserCookie);
  return { home: home?.slug, cookies, end: session.end };
}

/**
 * A screen of an app's draft as a PNG `width` pixels wide, its home screen unless `screen` names one: refused when the
 * app has no draft or no such screen, when its page can't be signed in, and as the server's pictures refuse.
 * @param {{ apps: { get: Function }, screenPictures: { draw: Function, tickets: { issue: Function } },
 *   server: import("node:http").Server, signIns?: Parameters<typeof signInFor>[0] }} drawing `signIns` the server's
 *   sign-in, its people's profiles and their homes, for a Builder's look (signInFor)
 * @param {{ options: object, chatReaders?: Function }} ctx whoever asks, as the data gate knows them
 * @param {{ home?: string, slug: string, screen?: string, params?: Record<string, string | number>, width?: number,
 *   cookie?: string, person?: string }} ask `home` the home's slug and `cookie` the asking person's own cookies, which
 *   the page signs in with; or, for a Builder's turn, `person`, the id of the person it works for, from the turn itself
 * @returns {Promise<Buffer>}
 */
export async function drawDraftScreen(drawing, ctx, ask) {
  const { home, slug, screen: asked = "", params = {}, width = PHONE.width, cookie = "", person = "" } = ask;
  const { apps } = drawing;
  const { app, version, definition } = await apps.get(slug, { version: "draft", botNames: false }, ctx.options);
  if (!version?.draft) throw new GateError(409, "This app has no draft to picture: save a draft first.", { code: "apps_draft_missing" });
  const key = asked || definition?.home;
  const screen = definition?.screens?.[key];
  if (!screen) {
    const screens = Object.keys(definition?.screens || {}).join(", ");
    throw new GateError(404, `No screen "${key}". Screens: ${screens}.`, { code: "apps_screen_not_found" });
  }
  const origin = loopbackOrigin(drawing.server);
  if (!origin) throw new GateError(503, "This server can't draw screens: it listens on no loopback address.", { code: "apps_picture_unavailable" });
  const where = { app, version, screen: { key, definition: screen }, params, width, origin };
  // The page reads the draft as someone signed in: the person asking, with their own cookies.
  if (cookie && home) return drawSignedIn(drawing.screenPictures, where, { home, cookie, cookies: [] });
  if (!person) throw new GateError(503, NO_SIGN_IN, { code: "apps_picture_signin" });
  const signedIn = await signInFor(drawing.signIns, ctx, person);
  try {
    return await drawSignedIn(drawing.screenPictures, where, { home: signedIn.home, cookie: "", cookies: signedIn.cookies });
  } finally {
    await signedIn.end().catch((error) => console.error("Ending a tryout's sign-in for its picture failed:", error));
  }
}

/**
 * The draft's screen drawn on the server's own browser, its page opened by a ticket: with `cookie` the asking person's
 * own, which the ticket gives the page, or `cookies` the browser carries itself.
 */
function drawSignedIn(screenPictures, { app, version, screen, params, width, origin }, { home, cookie, cookies }) {
  const { path, query } = draftScreenAddress(home, app.slug, screen, params);
  const page = new URL(path, origin).pathname;
  const ticket = screenPictures.tickets.issue({ cookie, path: page, draft: version.id });
  const search = new URLSearchParams([...query, ["version", "draft"], ["in", PICTURE_MARK], ["draft", version.id], ["ticket", ticket]]);
  return screenPictures.draw({ url: `${origin}${path}?${search}`, width, ...(cookies.length ? { cookies } : {}) });
}
