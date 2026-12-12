import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { ComputerFeature } from "../../packages/computer/src/server/ComputerFeature.js";

// D-80 as the app sets the computer feature up (ComputerFeature.js): a move of a home's files puts the home's awake
// computers to sleep first, as they write to its folders. The feature runs on stand-ins for its tables and the
// capabilities it requires: the home's one awake computer runs on another live server, which the sleep is sent to.

test("a move of a home's files starting puts that home's awake computer to sleep, on the server running it", async (context) => {
  context.mock.method(console, "warn", () => {});
  const asked = [];
  const resources = {
    chatComputers: {
      queryAll: async ({ filters }) => {
        asked.push(["awake computers", filters]);
        return filters.workspaceId === "3" ? [{ id: "5" }] : [];
      },
      get: async (id) => (id === "5" ? { serverId: "server-b", state: "awake", url: "", error: "", controlledBy: null, controlledAt: null } : null)
    },
    mercbotServers: {
      queryAll: async ({ filters }) => (filters.id === "server-b" ? [{ id: "server-b", url: "http://server-b.test" }] : [])
    }
  };
  const sent = [];
  context.mock.method(globalThis, "fetch", async (url, init) => {
    sent.push({ url, body: JSON.parse(init.body) });
    return Response.json({ result: null });
  });
  const moves = [];
  await ComputerFeature.setup({
    resourceRuntime: { own: async () => resources, declareSystemScope: () => () => ({}) },
    records: { directory: {}, chats: {}, messages: {} },
    http: { router: { register: () => {} } },
    fastify: { server: new EventEmitter(), addHook: () => {}, log: { error: () => {} } },
    notices: { subscribe: () => () => {}, publish: async () => {}, publishEach: async () => {} },
    files: { moves: { whenStarting: (listener) => moves.push(listener) }, store: {} },
    meter: { currentMeter: () => null },
    env: { MERCBOT_TEST_DESKTOPS: "stand-in", APP_ENV: "test" },
    placement: null,
    events: null
  }, {});
  assert.equal(moves.length, 1, "the feature listens for moves of a home's files");

  await moves[0]("3");
  assert.deepEqual(asked, [["awake computers", { workspaceId: "3", awake: true }]]);
  assert.deepEqual(sent, [{
    url: "http://server-b.test/api/internal/computer",
    body: { operation: "sleep", computerId: "5", args: [], meter: null }
  }]);
});
