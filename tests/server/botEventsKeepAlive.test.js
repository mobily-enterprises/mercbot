import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { registerRoutes } from "../../packages/bots/src/server/registerRoutes.js";
import { registeredRoutes } from "../support/routeStandIn.mjs";

// A page's bots event stream (GET …/bot-events) says it's alive every 20 seconds while it's open, so a proxy between
// the page and the server never closes it as idle. The 20 seconds pass on a moved clock. That it stops when the page
// goes is eventStreams.test.js's.

const ROUTE = "GET /api/w/:workspaceSlug/bot-events";

/** The stream's handler, its request's raw socket stand-in, and everything written to the page. */
function openStream() {
  const notices = { subscribe: () => () => {}, onMissed: () => () => {} };
  const { handler } = registeredRoutes((http) => registerRoutes(http, { bots: {}, approvals: {}, meter: {}, records: {}, notices, streams: new Set() })).get(ROUTE);
  const written = [];
  const raw = Object.assign(new EventEmitter(), { destroyed: false });
  const request = { raw, params: { workspaceSlug: "home-3" }, query: {}, user: { id: "7" }, workspace: { id: "3", slug: "home-3" } };
  const reply = { raw: { writeHead() {}, write: (chunk) => written.push(chunk), end() {} }, hijack() {} };
  return { start: () => handler(request, reply), written };
}

const KEEP_ALIVE = ": keep-alive\n\n";
const keepAlives = (written) => written.filter((chunk) => chunk === KEEP_ALIVE).length;

test("an open bots event stream writes a keep-alive every 20 seconds", async (context) => {
  context.mock.timers.enable({ apis: ["setInterval"] });
  const { start, written } = openStream();
  await start();
  assert.deepEqual(written, [": connected\n\n"]);
  context.mock.timers.tick(19999);
  assert.equal(keepAlives(written), 0, "not before 20 seconds");
  context.mock.timers.tick(1);
  assert.equal(keepAlives(written), 1);
  context.mock.timers.tick(40000);
  assert.deepEqual(written, [": connected\n\n", KEEP_ALIVE, KEEP_ALIVE, KEEP_ALIVE]);
});
