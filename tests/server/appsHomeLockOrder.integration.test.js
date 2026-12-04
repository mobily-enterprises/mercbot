import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { BOTH_FINISHED, deletedWhileStopped, outcome, stoppedAtInsert } from "../support/homeDelete.mjs";

// Every transaction that changes a home's apps takes the home's row first, as its delete does (D-130): restoring a
// version, removing a field and turning public screens off too, not only publishing. Each is stopped part way, holding
// its app, with audit_events held by another transaction; the home's delete starts then, and the hold ends once the
// delete waits. Taking the app before the home would deadlock the two, and PostgreSQL would break one off.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

/** A home with a published Sales app (two versions) on a deals table, and the operation to stop part way. */
async function homeWithSales(context, slug) {
  const home = await appsHome(context, { slug });
  const { apps: { registry, apps }, userId, options } = home;
  const person = { type: "person", id: String(userId), name: "Pat" };
  const deals = await registry.createTable(person, { key: "deals", fields: [{ key: "title", type: "text" }, { key: "status", type: "text" }] }, options);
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
  return { ...home, person, status: deals.fields.find((field) => field.key === "status") };
}

test("restoring a version takes the home first, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeWithSales(context, "apps-lock-restore");
  const { apps: { apps }, options, person } = home;
  const [, first] = (await apps.versions("sales", {}, options)).versions;
  const result = await deletedWhileStopped(home, { ...stoppedAtInsert("audit_events"), operation: () => apps.restore(person, "sales", first.id, {}, options) });
  assert.deepEqual(outcome(result), BOTH_FINISHED);
});

test("removing a field takes the home first, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeWithSales(context, "apps-lock-field");
  const { apps: { apps }, options, person, status } = home;
  const result = await deletedWhileStopped(home, { ...stoppedAtInsert("audit_events"), operation: () => apps.removeField(person, status.id, options) });
  assert.deepEqual(outcome(result), BOTH_FINISHED);
});

test("turning an app's public screens off takes the home first, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeWithSales(context, "apps-lock-public");
  const { apps: { apps }, options, person } = home;
  const result = await deletedWhileStopped(home, { ...stoppedAtInsert("audit_events"), operation: () => apps.setPublic(person, "sales", false, options) });
  assert.deepEqual(outcome(result), BOTH_FINISHED);
});
