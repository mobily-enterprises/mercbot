import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { createServer } from "../../server.js";
import { testServerEnv } from "../support/testEnv.mjs";
import { serverQueriesDuring } from "./characterization/http.mjs";

// The server reads its database as it starts (JSKIT's local auth checks whether the app has an
// account yet), so this file runs on its own copy of TEST_DB_NAME (npm test, `jskit test --databases`).
const runtimeEnv = Object.freeze(testServerEnv({
  AUTH_LOCAL_SESSION_SECRET: "server-test-only-session-secret",
  DB_CLIENT: "pg",
  HOST: "127.0.0.1",
  NODE_ENV: "test",
  APP_ENV: "test",
  PORT: "0",
  SERVER_SURFACE: "all"
}));

// The tests only read, so they share one server (a boot is about a second even when warm).
let app;
before(async () => {
  app = await createServer({ runtimeEnv });
});
after(() => app?.close());

test("the health check says only that the app is up", async () => {
  const healthResponse = await app.inject({
    method: "GET",
    url: "/api/health"
  });
  assert.equal(healthResponse.statusCode, 200);
  assert.deepEqual(healthResponse.json(), {
    ok: true,
    app: "account-app"
  });
});

test("an anonymous session is signed out, may sign in or register by password, and carries a CSRF token", async () => {
  const sessionResponse = await app.inject({
    method: "GET",
    url: "/api/session"
  });
  assert.equal(sessionResponse.statusCode, 200);
  const session = sessionResponse.json();
  assert.equal(session.authenticated, false);
  assert.equal(session.authCapabilities.features.password.login, true);
  assert.equal(session.authCapabilities.features.password.register, true);
  assert.match(session.csrfToken, /^\S{16,}$/u);
});

test("an app's logo is its Simple Icons mark, plain or on its tile, and an unknown app has none", async () => {
  // App logos come from Simple Icons, which loads with the first one asked for.
  const logo = await app.inject({ method: "GET", url: "/api/plugins/github/logo.svg" });
  assert.equal(logo.statusCode, 200);
  assert.match(logo.headers["content-type"], /^image\/svg\+xml/u);
  assert.match(logo.body, /^<svg [^>]*><title>GitHub<\/title><path fill="#FFFFFF" d="M/u);
  const tile = await app.inject({ method: "GET", url: "/api/plugins/github/logo.svg?tile=1" });
  assert.match(tile.body, /<rect width="24" height="24" rx="6" fill="#181717"\/>/u);
  assert.equal((await app.inject({ method: "GET", url: "/api/plugins/no-such-app/logo.svg" })).statusCode, 404);
});

test("bot routes require a signed-in user", async () => {
  const response = await app.inject({ method: "GET", url: "/api/w/any-home/bots" });
  assert.equal(response.statusCode, 401);
});

test("a copy invites nobody: JSKIT serves none of the invitation routes, and a home's people stay there", async () => {
  // A home's people and their roles are still asked for, by someone signed in.
  for (const url of ["/api/w/any-home/members", "/api/w/any-home/roles"]) {
    assert.equal((await app.inject({ method: "GET", url })).statusCode, 401, url);
  }
  const invitationRoutes = [
    ["GET", "/api/w/any-home/invites"],
    ["POST", "/api/w/any-home/invites"],
    ["DELETE", "/api/w/any-home/invites/1"],
    ["GET", "/api/workspace/invitations/resolve?filter%5Btoken%5D=any"],
    ["GET", "/api/workspace/invitations/pending"],
    ["POST", "/api/workspace/invitations/redeem"]
  ];
  // Each call carries the session's CSRF token, so a change is answered by its route, or the lack of one, and not
  // refused by JSKIT's CSRF check first.
  const session = await app.inject({ method: "GET", url: "/api/session" });
  const headers = {
    cookie: session.cookies.map(({ name, value }) => `${name}=${value}`).join("; "),
    "csrf-token": session.json().csrfToken
  };
  for (const [method, url] of invitationRoutes) {
    assert.equal((await app.inject({ method, url, headers })).statusCode, 404, `${method} ${url}`);
  }
});

// Another service calls an app's webhook (D-213) with no session and no CSRF token: the route answers it itself, only to
// POST, and a body past the limit is refused before anything reads it. The calls an open address takes are proved in
// appsWebhooks.integration.test.js.
test("an app's webhook answers a call to an unknown address from outside itself 404, with a body or none", async () => {
  const unknown = await app.inject({ method: "POST", url: "/api/hooks/4.not-a-seal", payload: { changed: 1 } });
  assert.deepEqual([unknown.statusCode, unknown.json()], [404, { error: "There is no webhook at this address.", code: "apps_webhook_missing" }]);
  const empty = await app.inject({ method: "POST", url: "/api/hooks/4.not-a-seal" });
  assert.deepEqual([empty.statusCode, empty.json()], [404, { error: "There is no webhook at this address.", code: "apps_webhook_missing" }], "a call with no body, as Google's are");
});

test("an app's webhook takes only POST: GET is no route, and another method's change is refused", async () => {
  // GET is no route; a change by another method, with no session's CSRF token, JSKIT refuses before any route.
  const others = [];
  for (const method of ["GET", "PUT", "PATCH", "DELETE"]) others.push((await app.inject({ method, url: "/api/hooks/4.not-a-seal" })).statusCode);
  assert.deepEqual(others, [404, 403, 403, 403]);
});

test("an app's webhook refuses a body too large 413, before anything reads it", async () => {
  let large;
  // No statement: the address (whose id, 4, is a number the route would look up) is never read.
  const statements = await serverQueriesDuring(async () => {
    large = await app.inject({ method: "POST", url: "/api/hooks/4.not-a-seal", payload: { text: "x".repeat(258 * 1024) } });
  });
  assert.deepEqual([large.statusCode, large.json().code, statements], [413, "FST_ERR_CTP_BODY_TOO_LARGE", 0]);
});

// Google's notices of a calendar's changes (D-215) say they are JSON and carry no body (Content-Type
// "application/json; utf-8", Content-Length 0): such a call reaches the route as one with no body.
test("an app's webhook takes a call that says it is JSON and has no body, as Google's notices are", async () => {
  const headers = { "content-type": "application/json; utf-8", "content-length": "0", "x-goog-channel-id": "ch-1", "x-goog-resource-state": "exists" };
  const notice = await app.inject({ method: "POST", url: "/api/hooks/4.not-a-seal", headers, payload: "" });
  assert.deepEqual([notice.statusCode, notice.json()], [404, { error: "There is no webhook at this address.", code: "apps_webhook_missing" }]);
});

// A webhook takes JSON (the owner, 2 Dec 2026): a form-encoded call, as some services send by default, is refused with
// words its sender can act on, before any address is looked up.
test("an app's webhook refuses a form-encoded call: 415, saying it takes JSON", async () => {
  const form = await app.inject({ method: "POST", url: "/api/hooks/4.not-a-seal", headers: { "content-type": "application/x-www-form-urlencoded" }, payload: "payload=%7B%7D" });
  assert.deepEqual([form.statusCode, form.json()], [415, {
    error: "A webhook takes a JSON body (application/json), or none: this call's is application/x-www-form-urlencoded.",
    code: "apps_webhook_json_only"
  }]);
});
