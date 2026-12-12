import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import test from "node:test";
import { startApps } from "../support/appsFeatures.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// A server that stops (D-19) ends every open apps-events stream first, so its pages reconnect to another server, and
// then finishes closing (AppsFeature's preClose).

const EVENTS = "GET /api/w/:workspaceSlug/apps-events";

test("closing the apps features ends an open apps-events stream", async (context) => {
  const knex = await connectTestDatabase();
  context.after(() => knex.destroy());
  // The apps features' routes as they register them, the apps-events stream's among them.
  const routes = new Map();
  const router = { register: (method, path, _options, handler) => routes.set(`${method} ${path}`, handler) };
  const started = await startApps({ knex, extras: { inputs: { "runtime.http": { router } } } });
  let stopped = false;
  context.after(() => stopped || started.stop());

  // A page's request for the stream on a real connection, handed to the route as JSKIT hands it a member's.
  let arrived;
  const arrival = new Promise((resolve) => { arrived = resolve; });
  const server = http.createServer((raw, res) => arrived({ raw, res }));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  context.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const client = http.get({ host: "127.0.0.1", port: server.address().port, path: "/api/w/home-3/apps-events" });
  client.on("error", () => {});
  const { raw, res } = await arrival;
  const request = { raw, params: { workspaceSlug: "home-3" }, query: {}, user: { id: "7" }, workspace: { id: "3", slug: "home-3" }, membership: { roleSid: "member" }, permissions: [], callOptions: async () => ({}) };
  const reply = { raw: res, hijack() {}, code: () => reply, send: () => reply };
  await routes.get(EVENTS)(request, reply);
  const [page] = await once(client, "response");
  page.setEncoding("utf8");
  const [first] = await once(page, "data");
  assert.equal(first, ": connected\n\n");

  const ended = once(page, "end");
  page.resume();
  await started.stop();
  stopped = true;
  assert.equal(res.writableEnded, true, "the server ended the stream as it closed");
  await ended;
});
