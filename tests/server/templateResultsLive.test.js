import assert from "node:assert/strict";
import test from "node:test";
import { RESULTS_FILE, resultsFileFor } from "../../packages/bots/src/server/templateResults.js";

// A test copy's own bot templates' results (MERCBOT_TEST_TEMPLATE_RESULTS, D-54) are read only outside staging and
// production (APP_ENV, D-87): there the committed results are always the ones read, whatever the setting says.
const OWN = "/srv/test-copy/template-results.json";

test("a test copy reads its own templates' results when it's given them", () => {
  for (const APP_ENV of ["test", "development"]) assert.equal(resultsFileFor({ APP_ENV, MERCBOT_TEST_TEMPLATE_RESULTS: OWN }), OWN, APP_ENV);
});

test("staging and production read the committed templates' results, whatever the test setting says", () => {
  for (const APP_ENV of ["staging", "production"]) {
    assert.equal(resultsFileFor({ APP_ENV, NODE_ENV: "production", MERCBOT_TEST_TEMPLATE_RESULTS: OWN }), RESULTS_FILE, APP_ENV);
  }
});

test("a copy given no results of its own reads the committed ones", () => {
  assert.equal(resultsFileFor({ APP_ENV: "test", MERCBOT_TEST_TEMPLATE_RESULTS: "  " }), RESULTS_FILE);
});
