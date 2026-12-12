import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { createAnyapi } from "../../packages/apps/src/server/anyapi.js";
import { loadTables } from "../../packages/apps/src/server/tables.js";

// Each server keeps one AnyAPI instance per home (anyapi.js, D-35, D-15): an instance found lacking a table the caller
// was given is built again, once however many callers find it so, and past the most homes a server keeps, the one used
// longest ago goes, its notices with it, and is built again on its next read.

/** Notices that never arrive, recording who listens and who stopped: another server's changes never reach this one. */
function deafNotices() {
  const listening = [];
  const stopped = [];
  return {
    listening,
    stopped,
    publish: async () => {},
    subscribe(channel, key) {
      listening.push(`${channel} ${key}`);
      return () => stopped.push(`${channel} ${key}`);
    }
  };
}

/**
 * Another server's AnyAPI over the home's database, which hears none of this one's notices, with each home's tables
 * read as AppsFeature reads them; `built` counts the instances it built, home by home.
 */
function otherServer(home) {
  const built = new Map();
  const notices = deafNotices();
  const anyapi = createAnyapi({
    knex: home.knex,
    notices,
    loadTables: (workspaceId) => {
      built.set(workspaceId, (built.get(workspaceId) ?? 0) + 1);
      return loadTables(home.handles, { context: home.systemContext.forWorkspace(workspaceId) });
    }
  });
  return { anyapi, built, notices };
}

/** A table made on this server after the other server built its instance of the home, which never heard of it. */
async function tableMadeElsewhere(home, other) {
  const stale = await other.anyapi.instanceFor(home.workspaceId);
  const notes = await home.apps.registry.createTable({ type: "person", id: home.userId }, { key: "notes", fields: [{ key: "text", type: "text" }] }, home.options);
  assert.equal(stale.resources[notes.id], undefined, "the other server's instance lacks it");
  return { stale, notes };
}

test("a home's instance lacking a given table is built again with it", async (context) => {
  const home = await appsHome(context, { slug: "apps-instance" });
  const other = otherServer(home);
  const { stale, notes } = await tableMadeElsewhere(home, other);
  const api = await other.anyapi.instanceFor(home.workspaceId, [notes]);
  assert.notEqual(api, stale);
  assert.ok(api.resources[notes.id], "the instance built again declares the table");
  const made = await api.resources[notes.id].post({ data: { [notes.fields[0].id]: "Milk" } });
  assert.equal(made[notes.fields[0].id], "Milk", "and its records are written through it");
  assert.equal(other.built.get(home.workspaceId), 2);
});

test("an instance built again for one caller is kept by the next who asks with the table", async (context) => {
  const home = await appsHome(context, { slug: "apps-instance-kept" });
  const other = otherServer(home);
  const { notes } = await tableMadeElsewhere(home, other);
  const api = await other.anyapi.instanceFor(home.workspaceId, [notes]);
  assert.equal(await other.anyapi.instanceFor(home.workspaceId, [notes]), api);
  assert.equal(other.built.get(home.workspaceId), 2);
});

test("two callers finding the same instance lacking a table at once build it again once", async (context) => {
  const home = await appsHome(context, { slug: "apps-instance-once" });
  const other = otherServer(home);
  const { notes } = await tableMadeElsewhere(home, other);
  const [first, second] = await Promise.all([other.anyapi.instanceFor(home.workspaceId, [notes]), other.anyapi.instanceFor(home.workspaceId, [notes])]);
  assert.equal(first, second);
  assert.equal(other.built.get(home.workspaceId), 2);
  assert.equal(await other.anyapi.instanceFor(home.workspaceId), first, "and the server keeps that one");
});

test("past 500 homes, a server's instance used longest ago goes, stops hearing its notices and is built again on its next read", async (context) => {
  const home = await appsHome(context, { slug: "apps-instance-most" });
  const other = otherServer(home);
  // Homes with no tables: each instance's own work, without reading a table.
  const homes = Array.from({ length: 501 }, (_, index) => `9${String(index).padStart(6, "0")}`);
  const first = await other.anyapi.instanceFor(homes[0]);
  for (const id of homes.slice(1)) await other.anyapi.instanceFor(id);
  assert.equal(other.notices.listening.length, 1002, "each home's two notices");
  // Its notices stop once its instance is let go, a turn later.
  await new Promise(setImmediate);
  assert.deepEqual(other.notices.stopped, [`apps-schema ${homes[0]}`, `apps-registry ${homes[0]}`]);
  assert.equal(await other.anyapi.instanceFor(homes[1]), await other.anyapi.instanceFor(homes[1]), "the next oldest is kept");
  assert.equal(other.built.get(homes[1]), 1);
  const again = await other.anyapi.instanceFor(homes[0]);
  assert.notEqual(again, first);
  assert.equal(other.built.get(homes[0]), 2);
});
