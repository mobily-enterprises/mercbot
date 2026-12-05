import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { BOTH_FINISHED, deletedWhileStopped, outcome, stoppedAtInsert } from "../support/homeDelete.mjs";

// The registry's changes to a field or a table (renaming a field, its checks, its choices, who may reach a table) write
// their audit row, which names the home, before they change the row (D-130's lock order, as choosing the home's time
// zone does): stopped at that first write they hold nothing of the home's yet, so a delete of the home started then goes
// through and the change finds the home gone. Changing the row first, the change held it while it waited to name the
// home, and the delete, holding the home and waiting for that row, deadlocked with it.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const GONE = /violates foreign key constraint "audit_events_workspace_id_foreign"$/u;

/** A home with a deals table (a title and a stage of two choices), and its person. */
async function homeWithDeals(context, slug) {
  const home = await appsHome(context, { slug });
  const person = { type: "person", id: String(home.userId), name: "Pat" };
  const deals = await home.apps.registry.createTable(person, {
    key: "deals",
    fields: [{ key: "title", type: "text" }, { key: "stage", type: "choice", choices: ["New", "Won"] }]
  }, home.options);
  const field = (key) => deals.fields.find((entry) => entry.key === key);
  return { ...home, person, deals, field };
}

/** How the delete and `operation`, stopped at its audit row, ended. */
async function deletedAtAudit(home, operation) {
  const { deleted, operation: ended } = await deletedWhileStopped(home, { ...stoppedAtInsert("audit_events"), operation });
  return { deleted, error: ended.error ?? null };
}

test("adding a field's choices names the home before it changes the field, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeWithDeals(context, "registry-hold-choices");
  const { registry } = home.apps;
  const result = await deletedAtAudit(home, () => registry.addChoices(home.person, home.field("stage").id, ["Lost"], home.options));
  assert.deepEqual(result.deleted, { count: 1 });
  assert.match(result.error, GONE);
});

test("renaming a field names the home before it changes the field, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeWithDeals(context, "registry-hold-rename");
  const { registry } = home.apps;
  const result = await deletedAtAudit(home, () => registry.renameField(home.person, home.field("title").id, { key: "name" }, home.options));
  assert.deepEqual(result.deleted, { count: 1 });
  assert.match(result.error, GONE);
});

test("changing a field's checks names the home before it changes the field, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeWithDeals(context, "registry-hold-checks");
  const { registry } = home.apps;
  const result = await deletedAtAudit(home, () => registry.changeChecks(home.person, home.field("title").id, { required: true }, home.options));
  assert.deepEqual(result.deleted, { count: 1 });
  assert.match(result.error, GONE);
});

test("choosing who may reach a table names the home before it changes the table, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeWithDeals(context, "registry-hold-access");
  const { registry } = home.apps;
  const result = await deletedAtAudit(home, () => registry.chooseAccess(home.person, "deals", { read: "everyone", change: "managers" }, home.options));
  assert.deepEqual(result.deleted, { count: 1 });
  assert.match(result.error, GONE);
});

// A calculated field's new formula locks the table's row first (the formula is checked against its fields), before
// anything names the home: it holds the home first, as publishing does, so a delete of the home started while it waits
// waits for it, and both finish (with the table locked first they deadlocked).
test("changing a calculated field's formula holds the home first, so a delete of the home never deadlocks with it", async (context) => {
  const home = await homeWithDeals(context, "registry-hold-formula");
  const { registry } = home.apps;
  const won = await registry.addField(home.person, "deals", { key: "won", type: "yesno", formula: "=stage == \"Won\"" }, home.options);
  const result = await deletedWhileStopped(home, {
    ...stoppedAtInsert("audit_events"),
    operation: () => registry.changeFormula(home.person, won.id, "=stage == \"New\"", home.options)
  });
  assert.deepEqual(outcome(result), BOTH_FINISHED);
});
