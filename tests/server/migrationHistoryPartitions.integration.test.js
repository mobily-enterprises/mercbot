import assert from "node:assert/strict";
import test, { after, before, describe } from "node:test";
import { DIALECTS } from "../../node_modules/@jskit-ai/database-runtime/src/server/testDatabaseSnapshots.js";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase, connectToAnotherDatabase } from "../support/testDatabase.mjs";

// The migration history proof (`npm run test:migrations`, JSKIT's jskit migration-history) compares a replay of every
// migration with the test snapshot. Mercbot's usage tables are partitioned by day and month, and the baseline makes
// their partitions around the day it runs (mercbot_charge_partitions), so a replay on another day than the snapshot's
// has other partitions' names, though the same tables. The proof compares a partitioned table as a whole (its
// definition and every row of its partitions) and not each dated partition by name (JSKIT database-runtime's
// testDatabaseSnapshots.js, since 0.2.155 without Mercbot's patch: D-261).

// The two databases, each with the table partitioned on a day of its own, are made in the suite's hook: a second
// database is a copy of the run's snapshot, restored for it and dropped once the suite ends (JSKIT's
// claimTestDatabaseCopy), work the test itself doesn't do.
describe("the migration history proof", () => {
  const cleanup = cleanupStack({ after });
  let first, second;
  const made = async (knex, day) => {
    await knex.raw("create table history_probe (id integer not null, at date not null) partition by range (at)");
    await knex.raw(`create table history_probe_${day.replaceAll("-", "")} partition of history_probe for values from ('${day}') to ('${day}'::date + 1)`);
    await knex.raw("insert into history_probe values (1, ?)", [day]);
  };
  before(async () => {
    first = await connectTestDatabase();
    cleanup.after(async () => {
      await first.raw("drop table if exists history_probe");
      await first.destroy();
    });
    second = await connectToAnotherDatabase(cleanup);
    await made(first, "2026-11-18");
    await made(second, "2026-11-19");
  });

  test("compares a partitioned table whole, never its partitions' dated names", async () => {
    const at = Date.now() / 1000;
    const window = [at - 60, at + 60];
    // As the proof connects: the run's own database settings, each database by its name.
    const config = {
      client: "pg",
      connection: { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: String(process.env.DB_PASSWORD ?? "") }
    };
    const probed = async (knex) => {
      const definitions = await DIALECTS.pg.definitions(config, knex.client.config.connection.database, window);
      return [...definitions.keys()].filter((name) => name.startsWith("history_probe")).sort();
    };
    assert.deepEqual(await probed(first), ["history_probe"]);
    assert.deepEqual(await probed(second), ["history_probe"]);
  });
});
