import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import knexLib from "knex";
import goalIndex from "../../migrations/20261222060000_usage_events_goal_index.cjs";
import goalChatIndex from "../../migrations/20270127120100_usage_events_goal_chat_index.cjs";
import { testDatabaseConfig } from "../support/testDatabase.mjs";

// The two indexes on usage_events built the online way (20261222060000_usage_events_goal_index.cjs and
// 20270127120100_usage_events_goal_chat_index.cjs) resume a run that stopped part way: a partition's index an earlier run
// left invalid is built again, a partition dropped while its index was being built is passed over, and any other
// failure stops the migration. Each test runs one migration on a usage_events of its own, partitioned by day, in a
// schema of its own (CREATE INDEX CONCURRENTLY can't run in a transaction), dropped after.

const MIGRATIONS = [
  { name: "ix_usage_events_goal", suffix: "_goal", migration: goalIndex },
  { name: "ix_usage_events_goal_chat", suffix: "_goal_chat", migration: goalChatIndex }
];

/** A connection whose one session works in a schema of its own holding a usage_events with two daily partitions. */
async function withUsageEvents(context) {
  const schema = `usage_index_${randomBytes(4).toString("hex")}`;
  const config = await testDatabaseConfig();
  const knex = knexLib({
    ...config,
    pool: { min: 1, max: 1, afterCreate: (connection, done) => connection.query(`SET search_path TO ${schema}`, done) }
  });
  context.after(async () => {
    await knex.raw(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await knex.destroy();
  });
  await knex.raw(`CREATE SCHEMA ${schema}`);
  await knex.raw(`CREATE TABLE usage_events (workspace_id bigint NOT NULL, bot_id bigint, user_id bigint, chat_id bigint,
    created_at timestamptz NOT NULL) PARTITION BY RANGE (created_at)`);
  await knex.raw("CREATE TABLE usage_events_20261217 PARTITION OF usage_events FOR VALUES FROM ('2026-12-17') TO ('2026-12-18')");
  await knex.raw("CREATE TABLE usage_events_20261218 PARTITION OF usage_events FOR VALUES FROM ('2026-12-18') TO ('2026-12-19')");
  return knex;
}

/** Each partition's index of the parent's, with whether it is valid, and whether the parent's is. */
async function indexes(knex, name) {
  const { rows } = await knex.raw(`
    select c.relname as partition, x.indisvalid as valid from pg_inherits attached
      join pg_index x on x.indexrelid = attached.inhrelid join pg_class c on c.oid = x.indrelid
    where attached.inhparent = to_regclass(?) order by c.relname`, [name]);
  const { rows: [parent] } = await knex.raw("select indisvalid as valid from pg_index where indexrelid = to_regclass(?)", [name]);
  return { partitions: rows.map((row) => [row.partition, row.valid]), parentValid: parent?.valid ?? null };
}

/** `knex` with its raw statements that build `partition`'s index handed to `instead` rather than run. */
function interceptingBuild(knex, partition, instead) {
  return new Proxy(knex, {
    get(target, property) {
      if (property !== "raw") return Reflect.get(target, property);
      return (sql, bindings) => String(sql).startsWith("CREATE INDEX CONCURRENTLY") && bindings?.[1] === partition
        ? instead(sql, bindings)
        : target.raw(sql, bindings);
    }
  });
}

for (const { name, suffix, migration } of MIGRATIONS) {
  test(`${name}: a partition's index an earlier run left invalid is built again and attached`, async (context) => {
    const knex = await withUsageEvents(context);
    // An unfinished concurrent build leaves its index invalid: a unique one over two equal rows fails just so.
    await knex.raw("INSERT INTO usage_events VALUES (1, 2, 3, 4, '2026-12-17T10:00:00Z'), (1, 2, 3, 4, '2026-12-17T10:00:00Z')");
    await assert.rejects(knex.raw(`CREATE UNIQUE INDEX CONCURRENTLY usage_events_20261217${suffix} ON usage_events_20261217 (workspace_id)`));
    assert.deepEqual((await knex.raw("select indisvalid as valid from pg_index where indexrelid = to_regclass(?)", [`usage_events_20261217${suffix}`])).rows, [{ valid: false }]);

    await migration.up(knex);

    assert.deepEqual(await indexes(knex, name), {
      partitions: [["usage_events_20261217", true], ["usage_events_20261218", true]],
      parentValid: true
    });
  });

  test(`${name}: a partition dropped while its index is built is passed over, and the others are indexed`, async (context) => {
    const knex = await withUsageEvents(context);
    const dropping = interceptingBuild(knex, "usage_events_20261217", async (sql, bindings) => {
      await knex.raw("DROP TABLE usage_events_20261217");
      return knex.raw(sql, bindings);
    });

    await migration.up(dropping);

    assert.deepEqual(await indexes(knex, name), { partitions: [["usage_events_20261218", true]], parentValid: true });
  });

  test(`${name}: a build failing on a partition still there stops the migration with its error`, async (context) => {
    const knex = await withUsageEvents(context);
    const failing = interceptingBuild(knex, "usage_events_20261217", async () => {
      throw new Error("could not build the index");
    });

    await assert.rejects(migration.up(failing), { message: "could not build the index" });
    assert.deepEqual(await indexes(knex, name), { partitions: [], parentValid: false });
  });
}
