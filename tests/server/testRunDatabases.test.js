import assert from "node:assert/strict";
import test from "node:test";
import { createKnexMigrationConfig } from "@jskit-ai/database-runtime/server/knexMigrationConfig";
import { testServerEnv } from "../support/testEnv.mjs";
import { testRun } from "../support/testRun.mjs";

// A node suite without databases (npm test, tests/support/unitRun.mjs) still takes DB_NAME from .env, the development
// database's name, with the rest of the connection: its files' processes, and the servers they start on
// testServerEnv(), must refuse to open it, or any database, before anything connects (JSKIT's test database guard).

test("a suite without databases gives its files, and the servers they start, no database to open, the development one included", async (context) => {
  const before = Object.assign({}, process.env);
  context.after(() => {
    for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name];
    Object.assign(process.env, before);
  });
  Object.assign(process.env, { DB_HOST: "127.0.0.1", DB_NAME: "mercbot_development", TEST_DB_NAME: "mercbot_test" });
  await testRun({ suite: "stand-in", fileBoundSeconds: 1, summedBoundSeconds: 1 }).globalSetup();

  const refused = /DB_NAME names mercbot_development, which is not one of the test databases the unit suite gave its test files \(none\)/u;
  assert.throws(() => createKnexMigrationConfig({ client: "pg", environment: process.env }), refused);
  // A server a test starts in its own process, given only testServerEnv(), refuses it too.
  const server = testServerEnv({ APP_ENV: "test" });
  delete process.env.JSKIT_TEST_DATABASE_GUARD;
  assert.throws(() => createKnexMigrationConfig({ client: "pg", environment: server }), refused);
});
