import assert from "node:assert/strict";
import test from "node:test";
import { registerHomeAddressRoutes } from "../../packages/homes/src/server/homeAddressRoutes.js";
import { callRoute, registeredRoutes } from "../support/routeStandIn.mjs";

// Whether a new home's address is free (D-295), asked before a home is made, as JSKIT reads it when it makes one. The
// workspaces' records are a stand-in holding the addresses homes have, a deleted one's too.

const FREE = "GET /api/home-addresses/:slug";
const route = registeredRoutes((http) => registerHomeAddressRoutes(http, {
  workspaceRecords: { listSlugsIn: async (slugs) => new Set(slugs.filter((slug) => ["smiths", "old-home"].includes(slug))) }
})).get(FREE);
const asked = (slug) => callRoute(route.handler, { params: { slug } }, { status: 200 });

test("an address no home has is free", async () => {
  assert.deepEqual(await asked("rossi"), { status: 200, body: { slug: "rossi", free: true } });
});

test("an address a home has, or a deleted home had, isn't free, however it's cased", async () => {
  assert.deepEqual([await asked("smiths"), await asked(" Old-Home ")], [
    { status: 200, body: { slug: "smiths", free: false } },
    { status: 200, body: { slug: "old-home", free: false } }
  ]);
});

test("only someone signed in may ask", () => {
  assert.equal(route.meta.auth, "required");
});

// One client address can't list which homes exist by asking address after address: 30 a minute, counted in the database
// every server shares (sharedRouteLimits.integration.test.js proves the count).
test("one client address may ask at most 30 times a minute", () => {
  assert.deepEqual(route.meta.rateLimit, { max: 30, timeWindow: "1 minute" });
});
