import assert from "node:assert/strict";
import test from "node:test";
import { createKnexMigrationConfig } from "@jskit-ai/database-runtime/server/knexMigrationConfig";
import { testServerEnv } from "../support/testEnv.mjs";

// A node test file's process (npm test, `jskit test --databases`) may open only its own copy of TEST_DB_NAME, and the
// copies it claims: .env's DB_NAME, the development database's name, can still reach it with the rest of the
// connection, so the file's process, and the servers it starts on testServerEnv(), must refuse to open it before
// anything connects (JSKIT's test database guard, which testServerEnv() keeps).

test("a test file, and the servers it starts, open its own copy and never the development database", (context) => {
  const guard = process.env.JSKIT_TEST_DATABASE_GUARD;
  context.after(() => {
    process.env.JSKIT_TEST_DATABASE_GUARD = guard;
  });
  const development = { ...testServerEnv({ APP_ENV: "test" }), DB_NAME: "mercbot_development" };
  const refused = /DB_NAME names mercbot_development, which is not one of the test databases this test file was given by `jskit test --databases`/u;
  assert.throws(() => createKnexMigrationConfig({ client: "pg", environment: development }), refused);
  assert.equal(createKnexMigrationConfig({ client: "pg", environment: testServerEnv() }).connection.database, process.env.TEST_DB_NAME);
  // A server a test starts in its own process, given only testServerEnv(), refuses it too.
  delete process.env.JSKIT_TEST_DATABASE_GUARD;
  assert.throws(() => createKnexMigrationConfig({ client: "pg", environment: development }), refused);
});
