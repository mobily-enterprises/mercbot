import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The home's views are found by part of their name (the bots' Library search, apps.js searchViews): what was typed is
// matched as written, so a % or _ in it is a character of the name, never a wildcard.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("a view searched by name takes a typed % or _ as itself, not as a wildcard", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "apps-view-search", knex });
  await knex("apps").insert([
    { id: "vs1", workspace_id: home.workspaceId, slug: "sale-100", name: "Sale 100% off", kind: "view" },
    { id: "vs2", workspace_id: home.workspaceId, slug: "sale-1000", name: "Sale 1000 off", kind: "view" },
    { id: "vs3", workspace_id: home.workspaceId, slug: "a-b", name: "Plan a_b", kind: "view" },
    { id: "vs4", workspace_id: home.workspaceId, slug: "axb", name: "Plan axb", kind: "view" }
  ]);
  const found = async (text) => (await home.apps.apps.searchViews(text, home.options)).map((view) => view.name);
  assert.deepEqual(await found("100%"), ["Sale 100% off"]);
  assert.deepEqual(await found("a_b"), ["Plan a_b"]);
  assert.deepEqual(await found("sale"), ["Sale 100% off", "Sale 1000 off"]);
});
