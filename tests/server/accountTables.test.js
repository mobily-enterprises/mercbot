import assert from "node:assert/strict";
import test from "node:test";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { TABLE_RESOURCES } from "../../packages/account/src/server/tableResources.js";

// The account feature's tables: TABLE_RESOURCES says it is every table resource the feature owns, so it names exactly
// the tables the feature owns (ACCOUNT_OWNS), in their order.

test("the account's table resources are exactly the tables the account feature owns, in order", () => {
  assert.deepEqual(
    TABLE_RESOURCES.map((resource) => resource.tableName),
    ACCOUNT_OWNS.map((entry) => entry.resource.tableName)
  );
  assert.deepEqual(TABLE_RESOURCES.map((resource) => resource.tableName), [
    "vault_items",
    "vault_home_keys",
    "vault_fingerprints",
    "usage_events",
    "usage_daily",
    "usage_monthly",
    "usage_tasks_daily",
    "computer_days",
    "usage_jobs"
  ]);
});
