import assert from "node:assert/strict";
import test from "node:test";
import { performance } from "node:perf_hooks";
import { appsHome } from "../support/appsHome.mjs";

// What a screen request works out from its app's version (the speed pass, apps.js createDerivedDefinitions): the
// definition by names and as its screens run is worked out once per server while the version's row and the home's
// tables are the same, not again on every query, button and open (2–6 ms of CPU each for the bigger apps); the registry
// keeps its table objects when its 5-second reload finds them unchanged, so that holds past the reload; a saved draft is
// worked out again.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("a version's running definition is worked out once while it and the home's tables stay the same", async (context) => {
  const home = await appsHome(context, { slug: "derived-defs" });
  await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const { apps, registry } = home.apps;
  const { app, errors } = await home.apps.installTemplate(ctx, "learn_to_program", {});
  assert.deepEqual(errors, []);
  const running = (version) => apps.get(app.slug, { version, botNames: false, running: true }, home.options);
  const times = [];
  const timed = async (version) => {
    const start = performance.now();
    const loaded = await running(version);
    times.push(Math.round((performance.now() - start) * 10) / 10);
    return loaded;
  };

  const first = await timed("draft");
  const again = await timed("draft");
  assert.equal(again.definition, first.definition, "the same running definition, not worked out again");
  assert.ok(Object.isFrozen(first.definition.screens), "shared, so frozen");

  // Past the registry's 5 seconds, its reload finds the tables unchanged and keeps them, and so the definition.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const tables = await registry.loadTables(home.options);
  context.mock.timers.tick(6000);
  assert.equal(await registry.loadTables(home.options), tables, "the same tables after a reload that found them unchanged");
  assert.equal((await timed("draft")).definition, first.definition);
  context.mock.timers.reset();

  // A saved draft is worked out again, as saved.
  const named = (await apps.get(app.slug, { version: "draft" }, home.options)).definition;
  const home1 = named.home;
  await apps.saveDraft(ctx.actor, app.slug, { ...named, screens: { ...named.screens, [home1]: { ...named.screens[home1], title: "Today's code" } } }, "title", home.options, { fromTemplate: true });
  const saved = await timed("draft");
  assert.notEqual(saved.definition, first.definition);
  assert.equal(saved.definition.screens[home1].title, "Today's code");
  context.diagnostic(`apps.get running (ms): ${times.join(", ")}`);
});
