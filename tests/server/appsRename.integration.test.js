import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";

// Renaming an app (the owner, 1 Dec): owners and admins give an app a new name, trimmed, 1 to 80 characters, from its
// tile's menu or its details; the name changes wherever it shows and its slug, the address, stays. A member is refused
// before anything else, a name that's empty or too long is refused, and each rename is in the activity trail.

/** A home of its own (`slug`) with the app Study, its owner and a member, and a rename by either through the route. */
async function studyApp(context, slug) {
  const home = await appsHome(context, { slug });
  const { apps: capability, options, userId, workspace } = home;
  const made = await capability.apps.createApp({ type: "person", id: userId, name: "Pat" }, { name: "Study", icon: "school" }, options);
  const owner = home.browser({ member: { userId, workspace } });
  const member = home.browser({ member: { userId, workspace, role: "member", permissions: [] } });
  const rename = (who, name) => who("PUT", `/api/w/${workspace.slug}/apps/${made.slug}/name`, { name });
  return { home, made, owner, member, rename };
}

test("a member renaming an app is refused before the name is looked at", async (context) => {
  const { member, rename } = await studyApp(context, "apps-rename-member");
  const refused = await rename(member, "");
  assert.deepEqual(
    [refused.status, refused.body],
    [403, { error: "Only the home's owners and admins can rename an app.", code: "apps_rename_forbidden", params: {} }]
  );
});

test("an app's new name that's empty or longer than 80 characters is refused", async (context) => {
  const { owner, rename } = await studyApp(context, "apps-rename-refused");
  for (const [name, error, code] of [["   ", "An app needs a name.", "apps_app_name_missing"], ["x".repeat(81), "An app's name is at most 80 characters.", "apps_app_name_long"]]) {
    const wrong = await rename(owner, name);
    assert.deepEqual([wrong.status, wrong.body], [400, { error, code, params: {} }], name);
  }
});

test("an owner renames an app, the name trimmed and its address staying", async (context) => {
  const { home, made, owner, rename } = await studyApp(context, "apps-rename-owner");
  const renamed = await rename(owner, "  Study: maths  ");
  assert.deepEqual([renamed.status, renamed.body], [200, { slug: made.slug, name: "Study: maths" }]);
  const now = await home.apps.apps.find(made.slug, home.options);
  assert.deepEqual([now.name, now.slug], ["Study: maths", made.slug], "the name changes; the address stays");
});

test("an app's rename is in the home's activity trail", async (context) => {
  const { home, made, owner, rename } = await studyApp(context, "apps-rename-trail");
  await rename(owner, "Study: maths");
  const trail = await home.knex("audit_events").where({ workspace_id: home.workspaceId, action: "app" }).whereRaw("changes \\? 'renamedApp'");
  assert.deepEqual(trail.map((row) => row.changes.renamedApp), [{ slug: made.slug, from: "Study", to: "Study: maths" }]);
});
