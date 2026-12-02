import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { buildAppTools } from "../../packages/bots/src/server/appTools.js";

// The Builder's data tools on the tables it has just made (a cheap model's run, 30 Nov): it made five tables at once,
// three of them refused, and read another table meanwhile. A refused table drops the home's AnyAPI instance, and the
// read rebuilt it from the tables committed so far, while a table still being made was declared on the instance just
// dropped: the new instance never had it, and every data_create and data_query on it said "Cannot read properties of
// undefined (reading 'post')", and field_add "(reading 'addKnexFields')", until something dropped the instance again.
// The race is made exact here: the table's making waits on a row this test holds with its key, uncommitted, while
// the refusal and the read happen.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

/** The Builder's apps tools in `home`, as a chat turn builds them, and a way to call one. */
function builderIn(home) {
  const directory = Object.freeze({ findBot: async () => ({ name: "Builder" }) });
  const tools = buildAppTools({
    apps: home.apps, directory, call: home.options, botId: "1", chatBotId: null, userId: home.userId, isBuilder: true,
    after: [], attempted: [], via: null, postLead: async () => {}, attempt: async () => ({ status: "waiting_for_approval" })
  });
  return { tools, run: (tool, input) => tool.execute(input, {}) };
}

/** Until another connection of the test database waits for a lock (the table's making, on the held key). */
async function untilWaitingOnALock(knex) {
  for (let tries = 0; tries < 500; tries += 1) {
    const { rows } = await knex.raw("select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
    if (rows[0].waiting > 0) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error("The table's making never waited on the held key.");
}

/**
 * Makes `key` while one of the Builder's other calls is refused and a read rebuilds the home's instance, as the cheap
 * model's parallel calls did; answers what table_create said.
 */
async function makeDuringARebuild(home, { tools, run }, input) {
  const holder = await home.knex.transaction();
  try {
    await holder("app_tables").insert({ id: `t_held_${input.key}`.slice(0, 24), workspace_id: home.workspaceId, key: input.key, label: "Held" });
    const making = run(tools.tableCreate, input);
    await untilWaitingOnALock(home.knex);
    const refused = await run(tools.tableCreate, { key: "trip_notes", fields: [{ key: "trip", type: "link" }] });
    assert.deepEqual(refused, { error: "A link field needs an existing table to point to (got \"\")." });
    assert.equal((await run(tools.dataQuery, { table: "trip_units" })).total, 0);
    await holder.rollback();
    return await making;
  } finally {
    if (!holder.isCompleted()) await holder.rollback();
  }
}

test("a table made while the home's records were rebuilt takes records and queries at once", async (context) => {
  const home = await appsHome(context, { slug: "apps-just-made" });
  const builder = builderIn(home);
  const { tools, run } = builder;
  assert.equal((await run(tools.tableCreate, { key: "trip_units", fields: [{ key: "name", type: "text" }] })).status, "created");
  await run(tools.dataQuery, { table: "trip_units" });

  const made = await makeDuringARebuild(home, builder, { key: "trip_stops", fields: [{ key: "name", type: "text", required: true }, { key: "order", type: "number" }] });
  assert.deepEqual([made.status, made.table], ["created", "trip_stops"]);
  const added = await run(tools.dataCreate, { table: "trip_stops", values: { name: "Coles", order: 1 } });
  assert.deepEqual([added.status, added.record?.name, added.record?.order], ["added", "Coles", 1], JSON.stringify(added));
  const found = await run(tools.dataQuery, { table: "trip_stops" });
  assert.equal(found.total, 1, JSON.stringify(found));
});

test("a field is added at once to a table made while the home's records were rebuilt", async (context) => {
  const home = await appsHome(context, { slug: "apps-just-made-field" });
  const builder = builderIn(home);
  const { tools, run } = builder;
  assert.equal((await run(tools.tableCreate, { key: "trip_units", fields: [{ key: "name", type: "text" }] })).status, "created");
  await run(tools.dataQuery, { table: "trip_units" });

  assert.equal((await makeDuringARebuild(home, builder, { key: "trip_items", fields: [{ key: "name", type: "text" }] })).status, "created");
  const field = await run(tools.fieldAdd, { table: "trip_items", key: "open_days", type: "number", label: "Keeps once open" });
  assert.deepEqual(field, { status: "added", field: "open_days" });
  const added = await run(tools.dataCreate, { table: "trip_items", values: { name: "Milk", open_days: 5 } });
  assert.deepEqual([added.record?.name, added.record?.open_days], ["Milk", 5], JSON.stringify(added));
});
