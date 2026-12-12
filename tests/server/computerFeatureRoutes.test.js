import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { ComputerFeature } from "../../packages/computer/src/server/ComputerFeature.js";
import { callRoute } from "../support/routeStandIn.mjs";

// The computer routes as the app serves them: registered by the computer feature on the capability it builds, not on
// createComputers' whole object as the routes' own tests give them. Every computer call a route makes must be in that
// capability. The feature runs on stand-ins for its tables and the capabilities it requires, with the Test Preview's
// stand-in desktops (standInDesktops.js), so nothing starts and no database is reached.

/** The computer feature set up as the app sets it up, on stand-ins; `alone` the chats the caller is alone in. */
async function servedRoutes(context, { alone, withComputer }) {
  context.mock.method(console, "warn", () => {});
  const routes = new Map();
  const asked = [];
  // The tables' handles: which of the chats asked for have a computer that ran, or a saved browser.
  const ran = (ids) => ids.filter((id) => withComputer.includes(id)).map((id) => ({ id }));
  const resources = {
    chatComputers: {
      queryAll: async ({ filters }) => {
        asked.push(["chat_computers", filters.id]);
        return ran(filters.id);
      },
      get: async () => null
    },
    chatBrowserState: {
      queryAll: async ({ filters }) => {
        asked.push(["chat_browser_state", filters.id]);
        return [];
      }
    }
  };
  const server = new EventEmitter();
  await ComputerFeature.setup({
    resourceRuntime: { own: async () => resources, declareSystemScope: () => () => ({}) },
    records: { directory: {}, chats: { aloneIn: async () => alone }, messages: {} },
    http: { router: { register: (method, routePath, _meta, handler) => routes.set(`${method} ${routePath}`, handler) } },
    fastify: { server, addHook: () => {}, log: { error: () => {} } },
    notices: { subscribe: () => () => {}, publish: async () => {}, publishEach: async () => {} },
    files: { moves: { whenStarting: () => {} }, store: {} },
    meter: {},
    env: { MERCBOT_TEST_DESKTOPS: "stand-in", APP_ENV: "test" },
    placement: null,
    events: null
  }, {});
  return { routes, asked };
}

test("Settings → Reset answers through the computer feature, the computers of the chats the person is alone in reset", async (context) => {
  const { routes, asked } = await servedRoutes(context, { alone: ["5", "6"], withComputer: ["5"] });
  const request = { workspace: { id: "3" }, user: { id: "2" }, permissions: [], params: {}, body: {}, query: {}, callOptions: async () => ({}) };
  assert.deepEqual(await callRoute(routes.get("POST /api/w/:workspaceSlug/computers/reset"), request, { status: 200 }), {
    status: 200,
    body: { reset: 1 }
  });
  assert.deepEqual(asked, [["chat_computers", ["5", "6"]], ["chat_browser_state", ["5", "6"]]], "one read of each table for them all");
});
