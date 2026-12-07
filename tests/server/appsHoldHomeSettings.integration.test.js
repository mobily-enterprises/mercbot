import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_THEME } from "../../packages/apps/src/shared/theme/index.js";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { BOTH_FINISHED, deletedWhileStopped, outcome, stoppedAtInsert } from "../support/homeDelete.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The home's own apps settings, its look, a person's pins, a template's update and a change to an app's scripts each lock
// one of the home's rows (its settings row, its look's row, the person's pins, the app, a script) before they first write
// a row naming the home. Like publishing (D-130's holdHome), each takes the home's own row first, as its delete does, so a
// delete of the home started while it is part way waits for it instead of deadlocking with it. Each is stopped part way,
// at a lock the test holds (its first write naming the home, or the row it changes); the home's delete starts then
// (tests/support/homeDelete.mjs).
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

/** A home on the test's own connection, on the bots' real records, and its person. */
async function homeOf(context, slug) {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug, knex, records: await startBotRecords(knex, cleanup) });
  return { ...home, person: { type: "person", id: home.userId, name: "Pat" } };
}

test("changing the home's look holds the home first, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeOf(context, "hold-home-theme");
  const { apps: { apps }, person, options } = home;
  // The look's row is there already, so the change locks it, writing nothing that names the home before its audit row.
  await apps.setHomeTheme(person, { ...DEFAULT_THEME, color: "#1E86FC" }, options);
  const result = await deletedWhileStopped(home, {
    ...stoppedAtInsert("audit_events"),
    operation: () => apps.setHomeTheme(person, { ...DEFAULT_THEME, color: "#0B7A3E" }, options)
  });
  assert.deepEqual(outcome(result), BOTH_FINISHED);
});

test("choosing the home's Builder holds the home first, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeOf(context, "hold-home-builder");
  const { apps: { apps }, person, options, knex, workspaceId, userId } = home;
  const [bot] = await knex("bots").insert({ workspace_id: workspaceId, made_by: userId, name: "Bea", color: "#1E86FC" }).returning("id");
  await apps.setBuilder(person, String(bot.id), options);
  const result = await deletedWhileStopped(home, {
    ...stoppedAtInsert("audit_events"),
    operation: () => apps.setBuilder(person, String(bot.id), options)
  });
  assert.deepEqual(outcome(result), BOTH_FINISHED);
});

// Its audit row, which names the home, is its first write: stopped there it holds nothing yet, so the delete goes through
// and the change finds the home gone. Locking the settings row first, it deadlocked with the delete.
test("choosing the home's time zone names the home before it locks its settings, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeOf(context, "hold-home-zone");
  const { apps: { homeZone }, person, options } = home;
  await homeZone.chooseZone(person, "Europe/Rome", options);
  const { deleted, operation } = await deletedWhileStopped(home, {
    ...stoppedAtInsert("audit_events"),
    operation: () => homeZone.chooseZone(person, "Australia/Perth", options)
  });
  assert.deepEqual(deleted, { count: 1 });
  assert.match(operation.error, /violates foreign key constraint "audit_events_workspace_id_foreign"$/u);
});

test("pinning apps holds the home first, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeOf(context, "hold-home-pins");
  const { apps: { apps }, person, options } = home;
  const sales = await apps.createApp(person, { name: "Sales" }, options);
  const notes = await apps.createApp(person, { name: "Notes" }, options);
  await apps.setPins([sales.id], options);
  // The new pin's check of its app waits on the test's lock of that app, after the home's old pins are locked to go.
  const result = await deletedWhileStopped(home, {
    stop: (held) => held.raw("SELECT id FROM apps WHERE id = ? FOR UPDATE", [notes.id]),
    stoppedAt: 'insert into "home_app_pins"',
    operation: () => apps.setPins([notes.id], options)
  });
  assert.deepEqual(outcome(result), BOTH_FINISHED);
});

test("updating an app from its template holds the home before it locks the app, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeOf(context, "hold-home-update");
  const { apps: capability, person, options } = home;
  const ctx = home.ctx(person);
  // Pocket money has a script: saving it to the update's draft locks the app, then makes the draft's version.
  const installed = await capability.installTemplate(ctx, "pocket_money", {});
  assert.deepEqual(installed.errors, []);
  await capability.apps.publish(person, installed.app.slug, {}, options);
  const result = await deletedWhileStopped(home, {
    ...stoppedAtInsert("app_versions"),
    operation: () => capability.updateFromTemplate(ctx, installed.app.slug)
  });
  assert.deepEqual(outcome(result), BOTH_FINISHED);
});

test("saving a script holds the home before it locks the app, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeOf(context, "hold-home-script");
  const { apps: { apps, scripts }, person, options } = home;
  await apps.createApp(person, { name: "Notes" }, options);
  const definition = { home: "main", screens: { main: { content: [{ type: "text", value: "Notes" }] } } };
  assert.deepEqual((await apps.saveDraft(person, "notes", definition, "v1", options)).errors, []);
  await apps.publish(person, "notes", {}, options);
  // With no draft, the script's save locks the app, then makes the draft's version.
  const script = { key: "two", kind: "source", summary: "Two rows", code: "async function main() { return [{ id: '1' }, { id: '2' }] }", tests: [{ name: "two", input: {}, records: {}, expect: [{ id: "1" }, { id: "2" }] }] };
  const result = await deletedWhileStopped(home, {
    ...stoppedAtInsert("app_versions"),
    operation: () => scripts.save(person, "notes", script, options)
  });
  assert.deepEqual(outcome(result), BOTH_FINISHED);
});

/** Pocket money installed from its template and published, not a fork yet: its script, kids_money, is live. */
async function templateApp(home) {
  const { apps: capability, person, options } = home;
  const installed = await capability.installTemplate(home.ctx(person), "pocket_money", {});
  assert.deepEqual(installed.errors, []);
  await capability.apps.publish(person, installed.app.slug, {}, options);
  const app = await capability.apps.find(installed.app.slug, options);
  assert.deepEqual({ templateKey: app.templateKey, forkedAt: app.forkedAt ?? null }, { templateKey: "pocket_money", forkedAt: null });
  return app;
}

/** Stops a script change at its first change to the app (making it a fork, D-141): the test's transaction locks the app. */
const atFork = (app) => ({
  stop: (held) => held.raw("SELECT id FROM apps WHERE id = ? FOR UPDATE", [app.id]),
  stoppedAt: 'update "apps"'
});

test("saving a script to a template's app holds the home before it makes the app a fork, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeOf(context, "hold-home-fork-save");
  const { apps: { scripts }, person, options } = home;
  const app = await templateApp(home);
  const script = { key: "two", kind: "source", summary: "Two rows", code: "async function main() { return [{ id: '1' }, { id: '2' }] }", tests: [{ name: "two", input: {}, records: {}, expect: [{ id: "1" }, { id: "2" }] }] };
  const result = await deletedWhileStopped(home, { ...atFork(app), operation: () => scripts.save(person, app.slug, script, options) });
  assert.deepEqual(outcome(result), BOTH_FINISHED);
});

test("taking a script away from a template's app holds the home before it makes the app a fork, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeOf(context, "hold-home-fork-remove");
  const { apps: { scripts }, person, options } = home;
  const app = await templateApp(home);
  const result = await deletedWhileStopped(home, { ...atFork(app), operation: () => scripts.remove(person, app.slug, "kids_money", options) });
  assert.deepEqual(outcome(result), BOTH_FINISHED);
});

test("switching a script off holds the home before it changes the script, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeOf(context, "hold-home-script-off");
  const { apps: { scripts }, person, options } = home;
  const app = await templateApp(home);
  // The live script's row, locked by the test: the switch waits there, then audits, naming the home.
  const result = await deletedWhileStopped(home, {
    stop: (held) => held.raw("SELECT id FROM app_scripts WHERE app_id = ? AND key = 'kids_money' AND NOT draft FOR UPDATE", [app.id]),
    stoppedAt: 'update "app_scripts"',
    operation: () => scripts.setEnabled(person, app.slug, "kids_money", false, options)
  });
  assert.deepEqual(outcome(result), BOTH_FINISHED);
});
