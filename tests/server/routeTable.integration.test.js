import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { defineProvider } from "@jskit-ai/kernel/shared/capabilities";
import { createServerWith } from "../../server.js";
import { checkCopyEnv } from "../support/templateCheck.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// Every route the real server registers on JSKIT's router, with the auth and home context it declares: the
// server tests that call a route's handler without a server (tests/support/routeStandIn.mjs) prove its body, and this
// file proves, for all of them at once, who may call it. JSKIT reads a route with no `auth` as public.
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must be this file's own test database copy: run it with npm test.");

// The routes anyone may call without signing in, in the order of their method and path, each for its reason. A route
// added to this list is a decision. Those without a note of their own are JSKIT's: the page's start, the service worker,
// signing in, out and up, a forgotten password, an address changed, and the mobile app's session and live-update bundles.
const PUBLIC = Object.freeze([
  "GET /api/bootstrap",
  // Google's, Microsoft's and GitHub's sign-in coming back, and the page that closes the sign-in window (D-31, D-128).
  "GET /api/connections/callback",
  "GET /api/connections/github/installed",
  "GET /api/connections/sign-in-page.js",
  "GET /api/mobile/bundles/:id/download",
  "GET /api/mobile/bundles/current",
  "GET /api/oauth/:provider/start",
  // A bot's published pages, opened by the frame's own token (pageRoutes.js).
  "GET /api/pages/*",
  // Connect apps' logos, catalogue and a plugin's source, the same for everyone.
  "GET /api/plugins/:pluginId/logo.png",
  "GET /api/plugins/:pluginId/logo.svg",
  "GET /api/plugins/:pluginId/source",
  "GET /api/plugins/catalogue",
  "GET /api/session",
  // The bot templates' gallery and a template's page, read as a visitor reads them.
  "GET /api/templates",
  "GET /api/templates/:slug",
  "GET /jskit-sw.js",
  "POST /api/email-change/confirm",
  // An app's webhook and a linked calendar's notices, sealed in their address (D-213, D-254).
  "POST /api/hooks/:token",
  "POST /api/hooks/layers/:token",
  // Another Mercbot server passing work to this one's computer, signed with the servers' shared secret (D-15).
  "POST /api/internal/computer",
  "POST /api/login",
  "POST /api/login/otp/request",
  "POST /api/login/otp/verify",
  "POST /api/logout",
  "POST /api/mobile/bundles/report",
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
  "POST /api/session/app/native-nonce",
  "POST /api/session/app/native-sign-in",
  "POST /api/session/app/refresh",
  "POST /api/session/app/revoke"
]);

// JSKIT's own routes of a home (workspaces-core), which find the home by its slug themselves rather than through the
// request's home context; every route of Mercbot's in a home takes it from the context.
const HOME_READ_BY_ITSELF = Object.freeze([
  "GET /api/w/:workspaceSlug",
  "GET /api/w/:workspaceSlug/settings",
  "PATCH /api/w/:workspaceSlug",
  "PATCH /api/w/:workspaceSlug/settings"
]);

// JSKIT's routes of the mobile app's live-update bundles, which another application's server calls with a key of its
// own (Authorization: Bearer), never a browser's session.
const KEY_ONLY = Object.freeze([
  "GET /api/mobile/bundles/status",
  "POST /api/mobile/bundles",
  "POST /api/mobile/bundles/pause",
  "POST /api/mobile/bundles/pin",
  "POST /api/mobile/bundles/unpin",
  "POST /api/mobile/bundles/withdraw"
]);

let app;
let dir;
let router;

before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "mercbot-route-table-"));
  // The router every feature registers its routes on, kept to list them once the server is made.
  const Probe = defineProvider({
    id: "test.route-table",
    requires: { http: "runtime.http" },
    setup: ({ http }) => {
      router = http.router;
    }
  });
  const runtimeEnv = await checkCopyEnv({
    ...testServerEnv(),
    AUTH_LOCAL_SESSION_SECRET: "route-table-test-only-secret",
    NODE_ENV: "test",
    APP_ENV: "test",
    HOST: "127.0.0.1",
    PORT: "0"
  }, { database: process.env.DB_NAME, dataDir: dir });
  app = await createServerWith({ runtimeEnv, providers: [Probe] });
});

after(async () => {
  await app?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

const label = (route) => `${route.method} ${route.path}`;
const isPublic = (route) => (route.auth ?? "public") === "public";
const routes = () => router.list().toSorted((a, b) => label(a).localeCompare(label(b)));

test("the routes anyone may call without signing in are exactly the ones Mercbot means to be public", () => {
  assert.deepEqual(routes().filter(isPublic).map(label), PUBLIC);
});

test("every route in a home asks for someone signed in, and is answered in the home the request names", () => {
  const inHome = routes().filter((route) => route.path.includes(":workspaceSlug"));
  assert.deepEqual(inHome.filter((route) => route.auth !== "required").map(label), [], "each asks for someone signed in");
  assert.deepEqual(inHome.filter((route) => route.contextPolicy !== "required").map(label), HOME_READ_BY_ITSELF);
});

test("the files routes read a place's folders one at a time, never its whole tree at once", () => {
  const files = routes().map(label).filter((each) => each.startsWith("GET /api/w/:workspaceSlug/files"));
  assert.deepEqual(files.filter((each) => each.endsWith("/files/folders")), []);
  assert.ok(files.includes("GET /api/w/:workspaceSlug/files"), "the listing of one folder is there");
});

const NEEDS_SESSION = Object.freeze([401, "auth.session.required", "Authentication required."]);
const NEEDS_KEY = Object.freeze([401, "auth.serviceKey.required",
  "This route takes a service key or a user key: send Authorization: Bearer <key>, and with a service key Act-As-User: <user id or email>."]);

/** A route's path with a value in each of its parameters: a home's slug, else 1. */
const filled = (routePath) => routePath.replace(/:workspaceSlug\b/gu, "any-home").replace(/:[A-Za-z]+/gu, "1").replace(/\*/gu, "x");

test("every route that asks for a signed-in person refuses someone who isn't signed in, before anything else", async () => {
  // A browser's session and CSRF token, so a change is refused for want of a person, not of the token.
  const session = await app.inject({ method: "GET", url: "/api/session" });
  const headers = {
    cookie: session.cookies.map(({ name, value }) => `${name}=${value}`).join("; "),
    "csrf-token": session.json().csrfToken
  };
  const unlike = [];
  for (const route of routes().filter((each) => !isPublic(each))) {
    const answer = await app.inject({ method: route.method, url: filled(route.path), headers });
    // JSKIT's JSON:API routes say it as JSON:API does (`errors`), the others as Mercbot's routes do.
    const body = answer.json();
    const said = [answer.statusCode, body.code ?? body.errors?.[0]?.code, body.error ?? body.errors?.[0]?.title];
    const expected = KEY_ONLY.includes(label(route)) ? NEEDS_KEY : NEEDS_SESSION;
    if (JSON.stringify(said) !== JSON.stringify(expected)) unlike.push(`${label(route)}: ${JSON.stringify(said)}`);
  }
  assert.deepEqual(unlike, []);
});
