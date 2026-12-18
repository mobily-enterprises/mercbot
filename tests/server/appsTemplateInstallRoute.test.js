import assert from "node:assert/strict";
import test from "node:test";
import { registerRoutes } from "../../packages/apps/src/server/registerRoutes.js";
import { GateError } from "../../packages/apps/src/server/validate.js";
import { callRoute, registeredRoutes } from "../support/routeStandIn.mjs";

// Get BotApps' Install (D-293): the app is published at once, ready to use, as the starter apps are; one whose draft
// needs the Builder, or whose publishing is refused, stays the draft it is, and the install stands. The runtime is a
// stand-in recording what the route asked of it; the install and the publishing themselves are proved in
// appsTemplates.integration.test.js.

const INSTALL = "POST /api/w/:workspaceSlug/apps-templates/:key/install";
const REFUSAL = "Not published: the test Adds stock failed. Ask the Builder to fix the app or the test, then publish again.";

/** The install route on a runtime whose install answers `installed` and whose publishing does `publish`, as an owner. */
async function install({ errors = [], publish = async () => ({ versionId: "71", number: 1 }) } = {}) {
  const done = [];
  const installed = { app: { id: "40", slug: "stock", name: "Stock" }, errors, skipped: 0, aiOn: false, bot: null };
  const appsRuntime = {
    installTemplate: async (ctx, key, settings) => (done.push(["installTemplate", key, settings]), installed),
    publishDraft: async (ctx, slug, how) => (done.push(["publishDraft", slug, how, ctx.actor.id]), publish())
  };
  const route = registeredRoutes((http) => registerRoutes(http, { appsRuntime, notices: {}, streams: new Set() })).get(INSTALL);
  const request = {
    workspace: { id: "3", slug: "home-3" },
    user: { id: "2", displayName: "Ben" },
    permissions: ["workspace.settings.update"],
    params: { key: "stock" },
    body: { sample: true },
    query: {},
    callOptions: async () => ({})
  };
  return { answer: await callRoute(route.handler, request), done, installed };
}

// Only this route, owners' and admins', switches on with the install what the app needs: its AI (D-136) and its jobs'
// notices (D-309).
const SETTINGS = { sample: true, again: false, fresh: false, allowAi: true, allowNotices: true };

test("an app installed from Get BotApps is published at once, by the owner who installed it", async () => {
  const { answer, done, installed } = await install();
  assert.deepEqual(answer, { status: 200, body: { ...installed, published: true } });
  assert.deepEqual(done, [["installTemplate", "stock", SETTINGS], ["publishDraft", "stock", { canManage: true }, "2"]]);
});

test("an app whose publishing is refused stays a draft, and the install answers why", async () => {
  const refused = async () => {
    throw new GateError(409, REFUSAL, { code: "apps_tests_failing" });
  };
  const { answer, installed } = await install({ publish: refused });
  assert.deepEqual(answer, { status: 200, body: { ...installed, published: false, publishError: REFUSAL } });
});

test("an app whose draft needs the Builder isn't published", async () => {
  const errors = [{ message: "Screen Stock reads a table this home doesn't have." }];
  const { answer, done, installed } = await install({ errors });
  assert.deepEqual(answer, { status: 200, body: { ...installed, published: false } });
  assert.deepEqual(done.map(([work]) => work), ["installTemplate"]);
});

test("the server failing to publish leaves the install standing as a draft, said in its log", async (context) => {
  const warned = context.mock.method(console, "warn", () => {});
  const failing = new Error("The connection was lost.");
  const broke = async () => {
    throw failing;
  };
  const { answer, installed } = await install({ publish: broke });
  assert.deepEqual(answer, {
    status: 200,
    body: { ...installed, published: false, publishError: "It couldn't be published just now: open its draft and publish it." }
  });
  assert.deepEqual(warned.mock.calls.map((call) => call.arguments), [["stock was installed but couldn't be published; it stays a draft.", failing]]);
});
