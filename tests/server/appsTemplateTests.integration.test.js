import assert from "node:assert/strict";
import test from "node:test";
import { TEMPLATES_WITH_TESTS, templateTests } from "../support/templateTests.mjs";

// Every template that carries tests (D-175) is installed in a home of its own and has its tests run, so a change to a
// template that breaks one of them fails the suite, as it would fail the person's app on its next save or update. A
// template's tests are the reference for what an app keeps: few, one for each thing a person does. The templates are
// shared among this file and appsTemplateTests2 and 3 (tests/support/templateTests.mjs): run one after another in one
// file, they took past the suite's file bound.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("the templates that carry tests include Shopping, the reference, and none has more than an app may", () => {
  assert.ok(TEMPLATES_WITH_TESTS.some((template) => template.key === "shopping_list"), "Shopping is the reference");
  assert.ok(TEMPLATES_WITH_TESTS.every((template) => template.definition.tests.length <= 20), "no template has more tests than an app may");
});

templateTests(0, 3);
