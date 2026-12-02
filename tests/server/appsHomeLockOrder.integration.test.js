import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";

// Every transaction that changes a home's apps takes the home's row first, as its delete does (D-130): restoring a
// version, removing a field and turning public screens off too, not only publishing. Each is stopped part way, holding
// its app, with audit_events held by another transaction; the home's delete starts then, and the hold ends once the
// delete waits. Taking the app before the home would deadlock the two, and PostgreSQL would break one off.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

async function waitingOn(knex, statement) {
  for (const until = Date.now() + 10_000; Date.now() < until;) {
    const { rows: [row] } = await knex.raw(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE ?",
      [`${statement}%`]
    );
    if (row.n) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail(`nothing waited on a lock running ${statement}`);
}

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

async function deletedWhileHeld(home, operation) {
  const { knex, workspaceId } = home;
  const held = await knex.transaction();
  await held.raw("LOCK TABLE audit_events IN SHARE MODE");
  let working = null;
  try {
    working = operation().then((value) => ({ value }), (error) => ({ error: error.message }));
    await waitingOn(knex, 'insert into "audit_events"');
    const deleting = knex("workspaces").where({ id: workspaceId }).del().then((count) => ({ count }), (error) => ({ error: error.message }));
    await waitingOn(knex, 'delete from "workspaces"');
    await held.commit();
    assert.deepEqual(await deleting, { count: 1 }, "the home is deleted");
  } finally {
    if (!held.isCompleted()) await held.rollback();
  }
  const done = await working;
  // It held the home, so it finished before the delete took the home; never broken off as a deadlock.
  assert.equal(done.error, undefined, `the operation finished: ${done.error}`);
}

test("restoring a version takes the home first, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeWithSales(context, "apps-lock-restore");
  const { apps: { apps }, options, person } = home;
  const [, first] = (await apps.versions("sales", {}, options)).versions;
  await deletedWhileHeld(home, () => apps.restore(person, "sales", first.id, {}, options));
});

test("removing a field takes the home first, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeWithSales(context, "apps-lock-field");
  const { apps: { apps }, options, person, status } = home;
  await deletedWhileHeld(home, () => apps.removeField(person, status.id, options));
});

test("turning an app's public screens off takes the home first, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeWithSales(context, "apps-lock-public");
  const { apps: { apps }, options, person } = home;
  await deletedWhileHeld(home, () => apps.setPublic(person, "sales", false, options));
});
