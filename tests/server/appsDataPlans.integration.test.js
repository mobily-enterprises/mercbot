import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { plansDuring } from "../support/queryCount.mjs";
import { createAppsRepository } from "../../packages/apps/src/server/appsRepository.js";
import { loadTables } from "../../packages/apps/src/server/tables.js";

// The apps' reads that grow with a home's history or with every home's rows read only the rows they answer: the home's
// Activity (newest first, by table too) whatever its history and the other homes', the home's tables and fields whatever
// the other homes have, and each script's newest coding-loop rounds whatever the app's past. Each read's plan is taken at a
// few rows and at a realistic size (planOf: indexes used whenever they fit, as on a large table), and reads no more rows
// at the larger.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const TABLES = ["t_plansaaaaaaaaaaaa", "t_plansbbbbbbbbbbbb", "t_plansccccccccccccc", "t_plansdddddddddddd"];

/**
 * appsHome on a connection of the test's own, closed once every other cleanup of the test has run: those on `cleanup`,
 * which runs newest first.
 */
async function plansHome(context, slug) {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  return { ...(await appsHome(cleanup, { slug, knex })), cleanup };
}

/** Another home of the test database's first person, gone when the test ends. */
async function otherHome(h, slug) {
  const [row] = await h.knex("workspaces")
    .insert({ slug: `${slug}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, name: "Other", owner_user_id: h.userId, is_personal: false })
    .returning("id");
  const id = String(row.id);
  h.cleanup.after(() => h.knex("workspaces").where({ id }).del());
  return id;
}

/** `count` audit entries in `homeId`, spread over TABLES, written as record changes are. */
async function addAudits(knex, homeId, count, userId) {
  await knex.raw(
    `insert into audit_events (workspace_id, actor, via, table_id, record_id, action, changes)
     select ?, jsonb_build_object('type', 'person', 'id', ?::text, 'name', 'Pat'), '{"kind":"data"}'::jsonb,
            (?::text[])[1 + g % 4], g::text, 'update', '{}'::jsonb
     from generate_series(1, ?) g`,
    [homeId, String(userId), TABLES, count]
  );
  await knex.raw("analyze audit_events");
}

/**
 * Whether each read at the realistic size read no more rows than at a few (the planner may take another path for a few
 * rows, reading a few more; it never reads more as the rows grow).
 */
const noMore = (many, few) => many.rows.length === few.rows.length && many.rows.every((rows, index) => rows <= few.rows[index]);

/** The rows each read of `table` that `work` sends reads, in their order, and the indexes they read them by. */
async function rowsRead(knex, table, work) {
  const plans = (await plansDuring(knex, work)).filter(({ sql }) => sql.includes(`"${table}"`));
  return {
    rows: plans.map((plan) => plan.rowsRead),
    indexes: plans.map((plan) => [...plan.indexes].sort().join(",")),
    sql: plans.map((plan) => plan.sql).join("\n")
  };
}

test("the home's Activity reads its newest 50 entries, and a table's, in the rows it reads at 240 entries as at 20,000 among another home's 100,000 newer", async (context) => {
  const h = await plansHome(context, "apps-plans-activity");
  const { gate } = h.apps;
  const ctx = h.ctx({ type: "person", id: h.userId, name: "Pat" });
  const read = () => rowsRead(h.knex, "audit_events", async () => {
    const all = await gate.activity(ctx, {});
    const ofTable = await gate.activity(ctx, { table: TABLES[2] });
    assert.deepEqual([all.length, ofTable.length], [50, 50]);
    assert.ok(ofTable.every((entry) => entry.tableId === TABLES[2]));
  });

  await addAudits(h.knex, h.workspaceId, 240, h.userId);
  const few = await read();
  await addAudits(h.knex, h.workspaceId, 20000, h.userId);
  // A busier home's entries, written since: newer than every one of this home's.
  await addAudits(h.knex, await otherHome(h, "apps-plans-busy"), 100000, h.userId);
  const many = await read();
  assert.ok(noMore(many, few), `at 20,000 entries the reads read ${many.rows} by ${many.indexes}, at 240 ${few.rows}:\n${many.sql}`);
  assert.deepEqual(many.indexes, ["ix_audit_events_home", "ix_audit_events_table"]);
});

test("a home's tables and fields are read in the rows it has, whatever 1,000 other tables' 20,000 fields", async (context) => {
  const h = await plansHome(context, "apps-plans-fields");
  const person = { type: "person", id: h.userId, name: "Pat" };
  for (const key of ["contacts", "deals", "notes"]) {
    await h.apps.registry.createTable(person, { key, fields: [{ key: "name", type: "text" }, { key: "amount", type: "number" }] }, h.options);
  }
  const read = () => rowsRead(h.knex, "app_fields", async () => {
    const tables = await loadTables(h.handles, h.options);
    assert.deepEqual(tables.map((table) => table.fields.length), [2, 2, 2]);
  });

  const few = await read();
  const other = await otherHome(h, "apps-plans-fields-other");
  const ids = Array.from({ length: 1000 }, (_, index) => `t_plans${String(index).padStart(12, "0")}`);
  await h.knex("app_tables").insert(ids.map((id, index) => ({ id, workspace_id: other, key: `t${index}`, label: `T ${index}` })));
  for (let start = 0; start < ids.length; start += 100) {
    await h.knex("app_fields").insert(ids.slice(start, start + 100).flatMap((tableId) => Array.from({ length: 20 }, (_, index) => ({
      id: `f_${tableId.slice(7)}${String(index).padStart(3, "0")}`, table_id: tableId, workspace_id: other, key: `f${index}`, label: `F ${index}`, type: "text", position: index
    }))));
  }
  await h.knex.raw("analyze app_tables, app_fields");
  const many = await read();
  assert.ok(noMore(many, few), `among 20,000 other fields the reads read ${many.rows}, alone ${few.rows}`);
  assert.deepEqual(many.indexes, ["ix_app_fields_home"]);
});

test("an app's Logic tab reads each script's newest 5 coding-loop rounds in the rows it reads at 60 rounds as at 5,000, an old script's too", async (context) => {
  const h = await plansHome(context, "apps-plans-rounds");
  const app = await h.apps.apps.createApp({ type: "person", id: h.userId, name: "Pat" }, { name: "Deals" }, h.options);
  const other = await h.apps.apps.createApp({ type: "person", id: h.userId, name: "Pat" }, { name: "Orders" }, h.options);
  const repository = createAppsRepository(h.handles);
  const keys = ["s0", "s1", "s2", "s3", "s4", "s5", "s6", "old"];
  const addRounds = async (appId, count, key = null) => {
    await h.knex.raw(
      `insert into app_script_rounds (workspace_id, app_id, script_key, round, passed, failed)
       select ?, ?, coalesce(?, 's' || (g % 7)), g, 1, 0 from generate_series(1, ?) g`,
      [h.workspaceId, appId, key, count]
    );
    await h.knex.raw("analyze app_script_rounds");
  };
  let rounds = null;
  const read = () => rowsRead(h.knex, "app_script_rounds", async () => {
    rounds = Map.groupBy(await repository.latestRounds(app.id, keys, 5, h.options), (round) => round.scriptKey);
  });

  // The script "old" was written first: every other round is newer than its own.
  await addRounds(app.id, 6, "old");
  await addRounds(app.id, 60);
  const few = await read();
  assert.deepEqual(rounds.get("old").map((round) => round.round), [6, 5, 4, 3, 2]);
  await addRounds(app.id, 5000);
  // Another app's rounds, the Builder's since: newer than every one of this app's.
  await addRounds(other.id, 5000);
  const many = await read();
  assert.deepEqual(keys.map((key) => rounds.get(key).length), [5, 5, 5, 5, 5, 5, 5, 5]);
  assert.deepEqual(rounds.get("old").map((round) => round.round), [6, 5, 4, 3, 2]);
  assert.deepEqual(rounds.get("s3").map((round) => round.round), [4994, 4987, 4980, 4973, 4966]);
  assert.ok(noMore(many, few), `at 5,000 rounds the read read ${many.rows} by ${many.indexes}, at 60 ${few.rows}:\n${many.sql}`);
  // Each script's newest through the home's index (a script of a few rounds may take the app's own), then each round by
  // its key: never the primary key backwards through the home's other rounds.
  const used = many.indexes[0].split(",");
  assert.ok(used.includes("ix_app_script_rounds_home"), many.indexes[0]);
  assert.deepEqual(used.filter((name) => !["app_script_rounds_pkey", "ix_app_script_rounds_home", "ix_app_script_rounds_script"].includes(name)), []);
});
