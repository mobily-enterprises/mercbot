import assert from "node:assert/strict";
import test from "node:test";
import { createDatabase } from "@jskit-ai/database-runtime/server/database";
import { createKnexMigrationConfig } from "@jskit-ai/database-runtime/server/knexMigrationConfig";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// A node test file's process (npm test, `jskit test --databases`) may open only its own copy of TEST_DB_NAME, and the
// copies it claims: .env's DB_NAME, the development database's name, can still reach it with the rest of the
// connection, so the file's process, and the servers it starts on testServerEnv(), must refuse to open it before
// anything connects (JSKIT's test database guard, which testServerEnv() keeps).

test("a test file, and the servers it starts, open its own copy and never the development database", (context) => {
  const guard = process.env.JSKIT_TEST_DATABASE_GUARD;
  context.after(() => {
    if (guard === undefined) delete process.env.JSKIT_TEST_DATABASE_GUARD;
    else process.env.JSKIT_TEST_DATABASE_GUARD = guard;
  });
  const development = { ...testServerEnv({ APP_ENV: "test" }), DB_NAME: "mercbot_development" };
  const refused = /DB_NAME names mercbot_development, which is not one of the test databases this test file was given by `jskit test --databases`/u;
  assert.throws(() => createKnexMigrationConfig({ client: "pg", environment: development }), refused);
  assert.equal(createKnexMigrationConfig({ client: "pg", environment: testServerEnv() }).connection.database, process.env.TEST_DB_NAME);
  // A server a test starts in its own process, given only testServerEnv(), refuses it too.
  delete process.env.JSKIT_TEST_DATABASE_GUARD;
  assert.throws(() => createKnexMigrationConfig({ client: "pg", environment: development }), refused);
});

test("a server a test starts opens its own database only on the file's own copy, in this process or its own", async (context) => {
  const guard = process.env.JSKIT_TEST_DATABASE_GUARD;
  context.after(() => {
    if (guard === undefined) delete process.env.JSKIT_TEST_DATABASE_GUARD;
    else process.env.JSKIT_TEST_DATABASE_GUARD = guard;
  });
  // The database every feature of a server shares (createServer() in this process, or bin/server.js a test spawns on
  // testServerEnv()), which a test file that only starts servers reaches through and nothing else.
  const open = (env) => createDatabase({ driver: { DIALECT_ID: "pg" }, env: { ...env, DB_CLIENT: "pg" } });
  const development = { ...testServerEnv({ APP_ENV: "test" }), DB_NAME: "mercbot_development" };
  const refused = /DB_NAME names mercbot_development, which is not one of the test databases this test file was given by `jskit test --databases`/u;
  assert.throws(() => open(development), refused);
  const { knex } = open(testServerEnv());
  context.after(() => knex.destroy());
  assert.equal(knex.client.config.connection.database, process.env.TEST_DB_NAME);
  delete process.env.JSKIT_TEST_DATABASE_GUARD;
  assert.throws(() => open(development), refused);
});

// Test files no longer check DB_NAME themselves: a server they start refuses first (above), and every connection through
// tests/support (connectTestDatabase and the helpers on it) goes through testDatabaseConfig(), which refuses first. These
// tests are that check, once.
/** Runs `check` with `settings` in this process's environment, then puts the environment back. */
async function withSettings(context, settings, check) {
  const before = Object.fromEntries(Object.keys(settings).map((name) => [name, process.env[name]]));
  context.after(() => {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  Object.assign(process.env, settings);
  await check();
}

test("a test's connection refuses a DB_NAME other than its own copy of TEST_DB_NAME, before connecting", async (context) => {
  const copy = process.env.TEST_DB_NAME;
  await withSettings(context, { DB_NAME: "mercbot_development" }, () =>
    assert.rejects(connectTestDatabase(), {
      message: `DB_NAME (mercbot_development) must be TEST_DB_NAME (${copy}), a disposable test database: run the file with npm test -- <file>, which gives it its own copy.`
    }));
});

test("a test's connection refuses when TEST_DB_NAME names no database", async (context) => {
  await withSettings(context, { TEST_DB_NAME: "  ", DB_NAME: "  " }, () =>
    assert.rejects(connectTestDatabase(), { message: "TEST_DB_NAME must name a disposable test database." }));
});
