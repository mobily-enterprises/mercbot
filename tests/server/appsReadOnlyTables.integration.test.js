import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";

// A table the person may only read (D-138): the running app's tables say so (`canChange`), so its screens offer them no
// change (appReadOnly.js). An owner keeps a family's list theirs to change; a child in the home reads it.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("a running app says which of its tables the person may change", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-read-only" });
  const { knex, apps: capability, options, userId, workspace, workspaceId } = home;
  await knex("workspace_memberships").insert({ workspace_id: workspaceId, user_id: userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const stamp = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  const kid = String((await knex("users").insert({ auth_provider: "test", auth_provider_user_sid: `kid-${stamp}`, email: `kid-${stamp}@example.com`, username: `kid${stamp}`, display_name: "Kid" }).returning("id"))[0].id);
  await knex("workspace_memberships").insert({ workspace_id: workspaceId, user_id: kid, role_sid: "member", status: "active" });
  cleanup.after(() => knex("users").where({ id: kid }).del());
  const owner = { type: "person", id: String(userId), name: "Pat" };
  const { registry, apps } = capability;
  await registry.createTable(owner, { key: "family", fields: [{ key: "name", type: "text", required: true }] }, options);
  await registry.createTable(owner, { key: "notes", fields: [{ key: "text", type: "text", required: true }] }, options);
  await registry.chooseAccess(owner, "family", { read: "everyone", change: "managers" }, options);
  await apps.createApp(owner, { name: "Family" }, options);
  const definition = {
    home: "people",
    screens: {
      people: {
        content: [
          { type: "records", kind: "list", from: "family", name: "person", title: "=row.name", empty: "Nobody yet." },
          { type: "records", kind: "list", from: "notes", name: "note", title: "=row.text", add: "quick", empty: "No notes." }
        ]
      }
    }
  };
  assert.deepEqual((await apps.saveDraft(owner, "family", definition, "v1", options)).errors, []);
  await apps.publish(owner, "family", { canManage: true }, options);

  const canChange = async (browser) => {
    const answer = await browser("GET", `/api/w/${workspace.slug}/apps/family`);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return Object.fromEntries(answer.body.tables.map((table) => [table.key, table.canChange]));
  };
  assert.deepEqual(await canChange(home.browser({ member: { userId: kid, workspace, role: "member", permissions: [] } })), { family: false, notes: true }, "the child reads the family's list, and changes notes");
  assert.deepEqual(await canChange(home.browser({ member: { userId, workspace } })), { family: true, notes: true }, "the owner changes both");
});
