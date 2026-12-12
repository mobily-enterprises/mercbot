import assert from "node:assert/strict";
import test from "node:test";
import { createRegistry } from "../../packages/apps/src/server/registry.js";
import { requestContextOptions } from "../support/requestContextOptions.mjs";

// Each server keeps a home's tables and listens for the other servers' changes to them (D-15), for at most 500 homes:
// the 501st home it reads stops it listening to the first and drops what it kept of it, so the next read of that home
// reads the tables again. Its handles and notices are stand-ins that keep what they were asked.
const optionsOf = (homeId) => requestContextOptions({ workspace: { id: String(homeId), slug: `home-${homeId}` }, user: { id: "1" } });

function registryOnStandIns() {
  const reads = [];
  const stopped = [];
  const listened = [];
  const resources = {
    appTables: { queryAll: async (_query, options) => (reads.push(options.context.workspace.id), []) },
    appFields: { queryAll: async () => [] },
    auditEvents: {}
  };
  const notices = {
    subscribe: (channel, key) => {
      listened.push([channel, key]);
      return () => stopped.push(key);
    },
    publish: async () => {}
  };
  const registry = createRegistry({ resources, anyapi: { origin: "this-server" }, notices, homes: { lock: async () => {} } });
  return { registry, reads, stopped, listened };
}

test("the 501st home a server reads stops it listening to the first home's changes", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: 0 });
  const { registry, stopped, listened } = registryOnStandIns();
  for (let home = 1; home <= 500; home += 1) await registry.loadTables(optionsOf(home));
  assert.deepEqual(stopped, []);
  await registry.loadTables(optionsOf(501));
  assert.deepEqual(stopped, ["1"]);
  assert.equal(listened.length, 501);
  assert.deepEqual(listened[0], ["apps-registry", "1"]);
});

test("a home dropped for the 501st reads its tables again, and listens again", async (context) => {
  // The clock stands still: a home's tables kept are trusted for 5 seconds, and none pass here.
  context.mock.timers.enable({ apis: ["Date"], now: 0 });
  const { registry, reads, listened } = registryOnStandIns();
  for (let home = 1; home <= 500; home += 1) await registry.loadTables(optionsOf(home));
  await registry.loadTables(optionsOf(2));
  assert.equal(reads.filter((home) => home === "2").length, 1, "a home still kept is read once");
  await registry.loadTables(optionsOf(501));
  await registry.loadTables(optionsOf(1));
  assert.deepEqual(reads.filter((home) => home === "1"), ["1", "1"]);
  assert.deepEqual(listened.at(-1), ["apps-registry", "1"]);
});
