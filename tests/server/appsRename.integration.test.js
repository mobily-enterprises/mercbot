import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";

// Renaming an app (the owner, 1 Dec): owners and admins give an app a new name, trimmed, 1 to 80 characters, from its
// tile's menu or its details; the name changes wherever it shows and its slug, the address, stays. A member is refused
// before anything else, a name that's empty or too long is refused, and each rename is in the activity trail.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("owners and admins rename an app, its address staying; members, empty and long names are refused", async (context) => {
  const home = await appsHome(context, { slug: "apps-rename" });
  const { knex, apps: capability, options, userId, workspace, workspaceId } = home;
  const made = await capability.apps.createApp({ type: "person", id: userId, name: "Pat" }, { name: "Study", icon: "school" }, options);
  const owner = home.browser({ member: { userId, workspace } });
  const member = home.browser({ member: { userId, workspace, role: "member", permissions: [] } });
  const rename = (who, name) => who("PUT", `/api/w/${workspace.slug}/apps/${made.slug}/name`, { name });

  const refused = await rename(member, "");
  assert.deepEqual([refused.status, refused.body.code], [403, "apps_rename_forbidden"], "a member is refused before the name is looked at");
  for (const [name, code] of [["   ", "apps_app_name_missing"], ["x".repeat(81), "apps_app_name_long"]]) {
    const wrong = await rename(owner, name);
    assert.deepEqual([wrong.status, wrong.body.code], [400, code], name);
  }

  const renamed = await rename(owner, "  Study: maths  ");
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
  assert.deepEqual(renamed.body, { slug: made.slug, name: "Study: maths" });
  const now = await capability.apps.find(made.slug, options);
  assert.deepEqual([now.name, now.slug], ["Study: maths", made.slug], "the name changes; the address stays");
  const trail = await knex("audit_events").where({ workspace_id: workspaceId, action: "app" }).whereRaw("changes \\? 'renamedApp'");
  assert.deepEqual(trail.map((row) => row.changes.renamedApp), [{ slug: made.slug, from: "Study", to: "Study: maths" }]);
});
