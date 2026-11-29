import assert from "node:assert/strict";
import test from "node:test";
import { connectTestDatabase, copyTestTemplate } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// The run's disposable databases (tests/support/testDatabase.mjs) are made, copied and dropped through TEST_DB_NAME. A
// test machine that has never run these tests hasn't that database yet: the run makes it first, instead of stopping at
// "database ... does not exist" before its first file.

test("a run on a test machine without TEST_DB_NAME makes it, then copies the template through it", async (context) => {
  const knex = await connectTestDatabase();
  // Named after this file's own copy, so a run that stops before its end drops them with its other copies.
  const fresh = `${process.env.TEST_DB_NAME}f`;
  const copy = `${fresh}c`;
  const drop = async () => {
    for (const name of [copy, fresh]) await knex.raw("DROP DATABASE IF EXISTS ?? WITH (FORCE)", [name]);
  };
  context.after(async () => {
    await drop();
    await knex.destroy();
  });
  await drop();

  await copyTestTemplate(copy, testServerEnv({ TEST_DB_NAME: fresh }), process.env.MERCBOT_TEST_TEMPLATE);
  assert.deepEqual((await knex("pg_database").whereIn("datname", [fresh, copy]).pluck("datname")).sort(), [copy, fresh].sort());
});
