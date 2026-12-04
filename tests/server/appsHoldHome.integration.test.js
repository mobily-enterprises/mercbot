import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { BOTH_FINISHED, deletedWhileStopped, outcome, stoppedAtInsert } from "../support/homeDelete.mjs";

// The transactions that lock one of a home's rows before they first write a row naming the home take the home's own row
// first, as its delete does (D-130's holdHome): an app's look, a field no app shows, a restored version. Each is stopped
// right after it locks its row, at its first write that names the home (that table held by another transaction); the
// home's delete starts then, and the hold ends once the delete waits. Holding the row before the home would deadlock the
// two, and PostgreSQL would break one off.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

/** A home with a published Sales app on a deals table, and a notes table no app shows. */
async function homeWithSales(context, slug) {
  const home = await appsHome(context, { slug });
  const { apps: { registry, apps }, userId, options } = home;
  const person = { type: "person", id: String(userId), name: "Pat" };
  await registry.createTable(person, { key: "deals", fields: [{ key: "title", type: "text" }] }, options);
  const notes = await registry.createTable(person, { key: "notes", fields: [{ key: "title", type: "text" }, { key: "extra", type: "text" }] }, options);
  await apps.createApp(person, { name: "Sales" }, options);
  const definition = {
    home: "list",
    screens: { list: { data: { all: { from: "deals" } }, content: [{ type: "table", rows: "=data.all", columns: [{ label: "Title", value: "=row.title" }], empty: "No deals yet: add one." }] } }
  };
  for (const summary of ["v1", "v2"]) {
    const saved = await apps.saveDraft(person, "sales", definition, summary, options);
    assert.deepEqual(saved.errors ?? [], [], "the draft saves");
    await apps.publish(person, "sales", {}, options);
  }
  return { ...home, person, extra: notes.fields.find((field) => field.key === "extra") };
}

test("changing an app's look holds the home first, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeWithSales(context, "apps-hold-theme");
  const { apps: { apps }, options, person } = home;
  const result = await deletedWhileStopped(home, { ...stoppedAtInsert("audit_events"), operation: () => apps.setAppTheme(person, "sales", { color: "#1E86FC" }, options) });
  assert.deepEqual(outcome(result), BOTH_FINISHED);
});

test("removing a field no app shows holds the home first, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeWithSales(context, "apps-hold-field");
  const { apps: { apps }, options, person, extra } = home;
  const result = await deletedWhileStopped(home, { ...stoppedAtInsert("audit_events"), operation: () => apps.removeField(person, extra.id, options) });
  assert.deepEqual(outcome(result), BOTH_FINISHED);
});

test("restoring a version holds the home before it locks the app, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeWithSales(context, "apps-hold-restore");
  const { apps: { apps }, options, person } = home;
  const [, first] = (await apps.versions("sales", {}, options)).versions;
  const result = await deletedWhileStopped(home, { ...stoppedAtInsert("app_versions"), operation: () => apps.restore(person, "sales", first.id, {}, options) });
  assert.deepEqual(outcome(result), BOTH_FINISHED);
});
