import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { seedChat } from "../../support/chatFixtures.mjs";
import { connectTestDatabase } from "../../support/testDatabase.mjs";
import { bootServer, browser, signUp } from "./http.mjs";
import { forget, seedBot, seedHome } from "./seed.mjs";

// Every route the server registers, tried as the security pass tries them: with no session, and as someone signed in
// who isn't in the home in the address. A home's routes answer neither (401, then 404 as for a home that isn't there,
// before any route reads its input), and the routes that answer without a session are exactly the ones meant to: each
// proves itself another way or says nothing private. A new route that forgets its guard fails here by name.

let app;
let knex;
let pat;
let sam;
let home;
let routes;
const ids = {};

/**
 * Every route as METHOD and path, from the server's own route tree (HEAD and OPTIONS are Fastify's, not Mercbot's):
 * each line of the tree is a piece of a path below the line one level up, with the methods that end there.
 */
function registeredRoutes(server) {
  const found = [];
  const pieces = [];
  for (const line of server.printRoutes({ commonPrefix: false }).split("\n")) {
    const [, indent, piece, methods] = /^((?:│ {3}| {4})*)[├└]── (.*?)(?: \(([A-Z, ]+)\))?$/u.exec(line) || [];
    if (piece === undefined) continue;
    const depth = indent.length / 4;
    pieces.length = depth;
    pieces.push(piece);
    if (!methods) continue;
    const path = pieces.join("");
    for (const method of methods.split(", ")) if (method !== "HEAD" && method !== "OPTIONS") found.push({ method, path });
  }
  return found;
}

/** A route's path with its parameters filled: the home in question, its bot and chat, and a plausible id elsewhere. */
function addressOf(path) {
  return path
    .replace(":workspaceSlug", home.slug)
    .replace(":botId", ids.bot)
    .replace(":chatId", ids.chat)
    .replace(/:[A-Za-z]+/gu, "1")
    .replace("*", "x");
}

before(async () => {
  knex = await connectTestDatabase();
  app = await bootServer();
  await app.ready();
  pat = await signUp(app, knex, "pat");
  sam = await signUp(app, knex, "sam");
  home = await seedHome(knex, pat.id);
  ids.bot = String((await seedBot(knex, home, pat.id, { name: "Pat's bot" })).id);
  ids.chat = String((await seedChat(knex, { homeId: home.id, title: "Kitchen", people: [pat.id], bots: [ids.bot] })).id);
  routes = registeredRoutes(app);
});

after(async () => {
  await app?.close();
  await forget(knex, [home], [pat, sam]);
  await knex?.destroy();
});

const inHome = (route) => route.path.startsWith("/api/w/:workspaceSlug/");
const send = (person, { method, path }) => person[method.toLowerCase()](addressOf(path), ...(method === "GET" || method === "DELETE" ? [] : [{}]));

test("the routes to try are the server's own, each package's and each depth of address among them", () => {
  const listed = new Set(routes.map(({ method, path }) => `${method} ${path}`));
  for (const route of [
    "POST /api/w/:workspaceSlug/chats/:chatId/messages",
    "PUT /api/w/:workspaceSlug/chats/:chatId/messages/:messageId/reaction",
    "POST /api/w/:workspaceSlug/files/upload",
    "DELETE /api/w/:workspaceSlug/vault/:itemId",
    "POST /api/w/:workspaceSlug/apps/:slug/publish",
    "POST /api/hooks/:token",
    "GET /api/health"
  ]) assert.ok(listed.has(route), `${route} is among the ${listed.size} routes found`);
});

test("no home route answers without a session", async () => {
  // A stranger at an address of their own, as a real one is: Sam's tries below aren't counted against theirs by a
  // route's rate limit (template-check takes one every 30 seconds from each address).
  const stranger = browser(app, { address: "127.0.0.2" });
  assert.equal((await stranger("GET", "/api/session")).status, 200);
  const answered = [];
  for (const route of routes.filter(inHome)) {
    const { status, body } = await stranger(route.method, addressOf(route.path), route.method === "GET" || route.method === "DELETE" ? undefined : {});
    if (status !== 401) answered.push(`${route.method} ${route.path}: ${status} ${body?.code || ""}`);
  }
  assert.deepEqual(answered, []);
});

test("no home route answers someone signed in who isn't in that home, whatever they send", async () => {
  const answered = [];
  for (const route of routes.filter(inHome)) {
    const { status, body } = await send(sam, route);
    if (status !== 404) answered.push(`${route.method} ${route.path}: ${status} ${body?.code || ""}`);
  }
  assert.deepEqual(answered, []);
});

test("the API routes that answer without a session are exactly those that prove themselves or say nothing private", async () => {
  const stranger = browser(app);
  await stranger("GET", "/api/session");
  const open = [];
  for (const route of routes.filter((each) => each.path.startsWith("/api/") && !inHome(each))) {
    const { status } = await stranger(route.method, addressOf(route.path), route.method === "GET" || route.method === "DELETE" ? undefined : {});
    if (status !== 401 && status !== 403) open.push(`${route.method} ${route.path}`);
  }
  assert.deepEqual(open.sort(), [
    // JSKIT's own: the page's start, the session (its CSRF token) and sign-in, sign-up and recovery, which a person's own
    // copy refuses at its gate (gate.js) and a copy that serves many people limits and answers alike (JSKIT local auth).
    "GET /api/bootstrap",
    // A connection's return from the provider, proved by its OAuth state, and its script and the GitHub App's Setup
    // page, which say nothing about anyone (D-31, D-128).
    "GET /api/connections/callback",
    "GET /api/connections/github/installed",
    "GET /api/connections/sign-in-page.js",
    "GET /api/health",
    // The phone app's screens, fetched before anyone signs in, from JSKIT's live updates (mobile-live-updates-core,
    // `auth: "public"`): the current bundle and its files, nothing about anyone.
    "GET /api/mobile/bundles/:id/download",
    "GET /api/mobile/bundles/current",
    "GET /api/oauth/:provider/start",
    // An integration's built-in source and logos, and the release's catalogue of them, the same for everyone.
    "GET /api/plugins/:pluginId/logo.png",
    "GET /api/plugins/:pluginId/logo.svg",
    "GET /api/plugins/:pluginId/source",
    "GET /api/plugins/catalogue",
    "GET /api/session",
    // The bot template gallery and a template's page.
    "GET /api/templates",
    "GET /api/templates/:slug",
    "POST /api/email-change/confirm",
    // rclone's Drive key, proved by its own random key (remoteMounts.js).
    "POST /api/files/drive-token",
    // An app's webhook, proved by its address's token (D-213).
    "POST /api/hooks/:token",
    // A linked calendar's notice, proved by the address the server sealed (D-254).
    "POST /api/hooks/layers/:token",
    "POST /api/login",
    "POST /api/login/otp/request",
    "POST /api/login/otp/verify",
    "POST /api/logout",
    // The phone app's report of installing a bundle (mobile-live-updates-core, public, as the two reads are).
    "POST /api/mobile/bundles/report",
    // Sign in with Apple's form_post and its server-to-server notices, proved by the attempt's state and Apple's
    // signature (JSKIT auth-web, public).
    "POST /api/oauth/apple/callback",
    "POST /api/oauth/apple/notifications",
    "POST /api/oauth/complete",
    "POST /api/password/forgot",
    "POST /api/password/recovery",
    "POST /api/password/reset",
    "POST /api/register",
    "POST /api/register/confirm",
    // A sign-up's confirmation by its emailed code (JSKIT 0.2.204, auth-web, public): the waiting tab's own registration,
    // told only to the browser that made it, and what a link's own code says about the registration it was sent for.
    "POST /api/register/confirmation/inspect",
    "POST /api/register/confirmation/resend",
    "POST /api/register/confirmation/status",
    // The phone app's own sign-in and session (JSKIT auth-web, public and rate-limited): a sign-in proved by its
    // provider's token and nonce, and a session refreshed or revoked by its own token.
    "POST /api/session/app/native-nonce",
    "POST /api/session/app/native-sign-in",
    "POST /api/session/app/refresh",
    "POST /api/session/app/revoke"
  ]);
});
