import assert from "node:assert/strict";
import test from "node:test";
import { connectTestDatabase, copyTestTemplate } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// The browser suite's disposable databases (tests/support/testDatabase.mjs's template and its copies) are made, copied
// and dropped through TEST_DB_NAME. A test machine that has never run these tests hasn't that database yet: the run
// makes it first, instead of stopping at "database ... does not exist" before its first worker. That run has no JSKIT
// test database guard, as this file has (`jskit test --databases` lets it open only its own copy): the machinery here
// is given one naming exactly the databases it opens, the server's own and the new TEST_DB_NAME.

test("a run on a test machine without TEST_DB_NAME makes it, then copies the template through it", async (context) => {
  const knex = await connectTestDatabase();
  // Named after this file's own copy, which no other file holds while it runs; any left by a run stopped before its
  // end are dropped first.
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

  const guard = JSON.stringify({ databases: ["postgres", fresh], given: "this test gave the browser suite's machinery" });
  // template0, PostgreSQL's own, stands in for the run's template: what the copy holds is not this test's question.
  await copyTestTemplate(copy, testServerEnv({ TEST_DB_NAME: fresh, JSKIT_TEST_DATABASE_GUARD: guard }), "template0");
  assert.deepEqual((await knex("pg_database").whereIn("datname", [fresh, copy]).pluck("datname")).sort(), [copy, fresh].sort());
});
