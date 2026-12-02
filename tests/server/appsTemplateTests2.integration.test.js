import assert from "node:assert/strict";
import { templateTests } from "../support/templateTests.mjs";

// The templates, part 2 of 4: each installed in a home of its own, its tests run and a fresh copy installed beside it
// (tests/support/templateTests.mjs; appsTemplateTests.integration.test.js has the rest).
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

templateTests(1, 4);
