import assert from "node:assert/strict";
import test from "node:test";
import { createKnexMigrationConfig } from "@jskit-ai/database-runtime/server/knexMigrationConfig";
import { testServerEnv } from "../support/testEnv.mjs";

// A node test file that isn't a database test (<name>.test.js, not <name>.integration.test.js) is given no database by
// `jskit test --databases` (JSKIT's testDatabaseFile.js, patched: patches/README.md): it holds none while it runs and
// leaves none to restore after it, and it may open none, so one that tries fails, naming the name a database test has,
// rather than reaching a database another file is using.

test("a test file that isn't a database test is given no database, and may open none", () => {
  const environment = testServerEnv();
  assert.throws(() => createKnexMigrationConfig({ client: "pg", environment }), {
    message: `DB_NAME names ${environment.DB_NAME}, which is not one of the test databases this test file, ` +
      "testDatabaseNone.test.js, was given by `jskit test --databases`, which gives a database only to a database test " +
      "(none): a test never reaches a development or production database. A test that opens a database is a database " +
      "test: name its file <name>.integration.test.js."
  });
});
