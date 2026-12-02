import assert from "node:assert/strict";
import test from "node:test";
import { TEST_LIMITS } from "../../packages/apps/src/shared/appTests.js";
import { TEMPLATES_WITH_TESTS, templateTests } from "../support/templateTests.mjs";

// Every template is installed in a home of its own (tests/support/templateTests.mjs): one that carries tests (D-175) has
// them run, so a change to a template that breaks one of them fails the suite, as it would fail the person's app on its
// next save or update, and one that can start fresh installs again as a fresh copy (D-141). A template's tests are the
// reference for what an app keeps: few, one for each thing a person does. The templates are shared among this file and
// appsTemplateTests2 to 4: run one after another in one file, they took past the suite's file bound.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("Shopping, the reference, is among the templates that carry tests", () => {
  assert.ok(TEMPLATES_WITH_TESTS.some((template) => template.key === "shopping_list"), "Shopping is the reference");
});

test("no template carries more tests than an app may", () => {
  assert.deepEqual(TEMPLATES_WITH_TESTS.filter((template) => template.definition.tests.length > TEST_LIMITS.tests).map((template) => template.key), []);
});

templateTests(0, 4);
