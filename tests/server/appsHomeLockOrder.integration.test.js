import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { BOTH_FINISHED, deletedWhileStopped, outcome, stoppedAtInsert } from "../support/homeDelete.mjs";

// Every transaction that locks or changes one of a home's rows before it first writes a row naming the home takes the
// home's own row first, as its delete does (D-130's holdHome): an app's look, removing a field an app shows and one no
// app shows, turning public screens off and restoring a version, not only publishing. Each is stopped part way, at its
// first write that names the home after it locks its row (audit_events, or app_versions for a restore, that table held
// by another transaction); the home's delete starts then, and the hold ends once the delete waits. Taking the row
// before the home would deadlock the two, and PostgreSQL would break one off.

/**
 * A home with a published Sales app (two versions) on a deals table whose status the app shows, and a notes table no
 * app shows.
 */
async function homeWithSales(context, slug) {
  const home = await appsHome(context, { slug });
  const { apps: { registry, apps }, userId, options } = home;
  const person = { type: "person", id: String(userId), name: "Pat" };
  const deals = await registry.createTable(person, { key: "deals", fields: [{ key: "title", type: "text" }, { key: "status", type: "text" }] }, options);
  const notes = await registry.createTable(person, { key: "notes", fields: [{ key: "title", type: "text" }, { key: "extra", type: "text" }] }, options);
  await apps.createApp(person, { name: "Sales" }, options);
  const definition = {
    home: "list",
    screens: { list: { data: { all: { from: "deals" } }, content: [{ type: "table", rows: "=data.all", columns: [{ label: "Title", value: "=row.title" }, { label: "Status", value: "=row.status" }], empty: "No deals yet: add one." }] } }
  };
  const saved = await apps.saveDraft(person, "sales", definition, "v1", options);
  assert.deepEqual(saved.errors ?? [], [], "the first draft saves");
  await apps.publish(person, "sales", {}, options);
  await apps.saveDraft(person, "sales", { ...definition, screens: { list: { ...definition.screens.list, content: [{ type: "text", value: "Deals" }, ...definition.screens.list.content] } } }, "v2", options);
  await apps.publish(person, "sales", {}, options);
  return {
    ...home,
    person,
    status: deals.fields.find((field) => field.key === "status"),
    extra: notes.fields.find((field) => field.key === "extra")
  };
}

test("changing an app's look holds the home first, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeWithSales(context, "apps-hold-theme");
  const { apps: { apps }, options, person } = home;
  const result = await deletedWhileStopped(home, { ...stoppedAtInsert("audit_events"), operation: () => apps.setAppTheme(person, "sales", { color: "#1E86FC" }, options) });
  assert.deepEqual(outcome(result), BOTH_FINISHED);
});

test("removing a field an app shows takes the home first, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeWithSales(context, "apps-lock-field");
  const { apps: { apps }, options, person, status } = home;
  const result = await deletedWhileStopped(home, { ...stoppedAtInsert("audit_events"), operation: () => apps.removeField(person, status.id, options) });
  assert.deepEqual(outcome(result), BOTH_FINISHED);
});

test("removing a field no app shows holds the home first, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeWithSales(context, "apps-hold-field");
  const { apps: { apps }, options, person, extra } = home;
  const result = await deletedWhileStopped(home, { ...stoppedAtInsert("audit_events"), operation: () => apps.removeField(person, extra.id, options) });
  assert.deepEqual(outcome(result), BOTH_FINISHED);
});

test("turning an app's public screens off takes the home first, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeWithSales(context, "apps-lock-public");
  const { apps: { apps }, options, person } = home;
  const result = await deletedWhileStopped(home, { ...stoppedAtInsert("audit_events"), operation: () => apps.setPublic(person, "sales", false, options) });
  assert.deepEqual(outcome(result), BOTH_FINISHED);
});

test("restoring a version holds the home before it locks the app, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeWithSales(context, "apps-hold-restore");
  const { apps: { apps }, options, person } = home;
  const [, first] = (await apps.versions("sales", {}, options)).versions;
  const result = await deletedWhileStopped(home, { ...stoppedAtInsert("app_versions"), operation: () => apps.restore(person, "sales", first.id, {}, options) });
  assert.deepEqual(outcome(result), BOTH_FINISHED);
});
