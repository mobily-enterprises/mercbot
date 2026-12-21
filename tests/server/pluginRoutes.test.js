import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { registerRoutes } from "../../packages/integrations/src/server/registerRoutes.js";
import { ConnectionError } from "../../packages/integrations/src/server/oauth.js";
import { registeredRoutes } from "../support/routeStandIn.mjs";

// The public pages and files of Connect apps (D-33, D-34, D-128): an app's own definition for "View source", its logos,
// the page GitHub shows after Mercbot's GitHub App is installed, and the page a sign-in ends on. The routes are
// registered on a stand-in router and called as Fastify would; the catalogue is a stand-in, the logos the release's own.

const CATALOGUE = [
  { id: "github", name: "GitHub", logo: "github" },
  { id: "1inch", name: "1inch", logoImage: "/api/plugins/1inch/logo.png" },
  { id: "no-logo", name: "No logo" }
];

/** The Connect apps routes on a stand-in router, by "METHOD path", with `connections` standing in for the sign-ins. */
function routes(connections = {}) {
  return registeredRoutes((http) => registerRoutes(http, { integrations: { connections }, catalogue: CATALOGUE, env: { APP_PUBLIC_URL: "https://mercbot.example" } }));
}

/** Calls a route's handler as Fastify would: what it answered, its status and headers. */
async function call({ handler }, request) {
  const reply = { status: 200, headers: {}, body: undefined };
  const fake = {
    code(status) { reply.status = status; return this; },
    header(name, value) { reply.headers[name] = value; return this; },
    send(body) { reply.body = body; return this; },
    clearCookie() { return this; }
  };
  await handler({ params: {}, query: {}, headers: {}, cookies: {}, ...request, callOptions: async () => ({ context: {} }) }, fake);
  return reply;
}

/** What a sign-in page says (signInPage.js): its title, whether it connected, its heading and its sentence. */
function pageWords(body) {
  const [, title] = /<title>([^<]*)<\/title>/u.exec(body) ?? [];
  const [, result] = /<main data-result="([a-z]+)"/u.exec(body) ?? [];
  const [, heading, text] = /<h1>([^<]*)<\/h1><p>([^<]*)<\/p>/u.exec(body) ?? [];
  return { title, result, heading, text };
}

test("an app's own definition is its catalogue entry as JSON, and an app not in the catalogue has none", async () => {
  const source = routes().get("GET /api/plugins/:pluginId/source");
  const found = await call(source, { params: { pluginId: "github" } });
  assert.deepEqual(
    [found.status, found.headers["content-type"], found.body],
    [200, "application/json; charset=utf-8", `${JSON.stringify(CATALOGUE[0], null, 2)}\n`]
  );
  const missing = await call(source, { params: { pluginId: "nowhere" } });
  assert.deepEqual([missing.status, missing.body], [404, { error: "No such app." }]);
});

test("an app's own site icon is the release's PNG, kept a day, and an app without one, or not in the catalogue, has none", async () => {
  const image = routes().get("GET /api/plugins/:pluginId/logo.png");
  const found = await call(image, { params: { pluginId: "1inch" } });
  assert.deepEqual([found.status, found.headers], [200, {
    "content-type": "image/png",
    "x-content-type-options": "nosniff",
    "cache-control": "public, max-age=86400"
  }]);
  assert.deepEqual(found.body, await readFile(new URL("../../plugins/logos/1inch.png", import.meta.url)));
  for (const pluginId of ["no-logo", "nowhere"]) {
    const missing = await call(image, { params: { pluginId } });
    assert.deepEqual([missing.status, missing.body], [404, { error: "No logo." }], pluginId);
  }
});

test("an app's mark is an SVG kept a day, and an app without one, or not in the catalogue, has none", async () => {
  const mark = routes().get("GET /api/plugins/:pluginId/logo.svg");
  const found = await call(mark, { params: { pluginId: "github" } });
  assert.deepEqual([found.status, found.headers], [200, { "content-type": "image/svg+xml", "cache-control": "public, max-age=86400" }]);
  assert.match(found.body, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 24 24"><title>GitHub<\/title><path /u);
  for (const pluginId of ["no-logo", "nowhere"]) {
    const missing = await call(mark, { params: { pluginId } });
    assert.deepEqual([missing.status, missing.body], [404, { error: "No logo." }], pluginId);
  }
});

test("the page after installing Mercbot's GitHub App says it's installed, or that its repositories changed, and is never kept", async () => {
  const installed = routes().get("GET /api/connections/github/installed");
  const titles = {
    install: "Mercbot&#39;s GitHub App is installed on GitHub",
    update: "The repositories Mercbot&#39;s GitHub App reaches are changed"
  };
  for (const [action, title] of Object.entries(titles)) {
    const page = await call(installed, { query: { installation_id: "1", setup_action: action } });
    assert.deepEqual([page.status, page.headers], [200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }], action);
    assert.deepEqual(pageWords(page.body), {
      title,
      result: "connected",
      heading: title,
      text: "Your bots can ask to use the repositories you chose, and each one asks you first. You can change them on GitHub at any time."
    }, action);
  }
});

test("a sign-in that didn't connect ends on a page saying why, in the sign-in's words or plain ones, and is never kept", async (context) => {
  const failing = (error) => routes({ callback: async () => { throw error; } }).get("GET /api/connections/callback");
  const said = await call(failing(new ConnectionError(400, "The Google sign-in was cancelled.", { code: "integrations_sign_in_cancelled" })), {
    query: { state: "s" }
  });
  assert.deepEqual([said.status, said.headers], [200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }]);
  assert.deepEqual(pageWords(said.body), { title: "Couldn&#39;t connect", result: "failed", heading: "Couldn&#39;t connect", text: "The Google sign-in was cancelled." });

  const logged = context.mock.method(console, "error", () => {});
  const plain = await call(failing(new Error("the database went away")), { query: { state: "s" } });
  assert.deepEqual([plain.status, plain.headers], [200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }]);
  assert.deepEqual(pageWords(plain.body), {
    title: "Couldn&#39;t connect",
    result: "failed",
    heading: "Couldn&#39;t connect",
    text: "The sign-in didn&#39;t go through. Try again from Connect accounts."
  });
  assert.deepEqual(logged.mock.calls.map((entry) => entry.arguments), [["Sign-in callback failed: the database went away"]]);
});
