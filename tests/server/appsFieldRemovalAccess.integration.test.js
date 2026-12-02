import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";

// Removing a field changes a table (D-35), so on a private table (D-138) it is for whom its owners let change it, and its
// impact, which names the table's apps and labels, for whom may read it: everyone else is refused at both routes.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("a field of a private table is removed, and its impact shown, only to whom may change it", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-field-private" });
  const { knex, userId, workspaceId, workspace, options, apps: { registry } } = home;
  const stamp = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  const member = async (name, role) => {
    const id = String((await knex("users").insert({
      auth_provider: "test", auth_provider_user_sid: `${name}-${stamp}`, email: `${name}-${stamp}@example.com`, username: `${name}${stamp}`, display_name: name
    }).returning("id"))[0].id);
    await knex("workspace_memberships").insert({ workspace_id: workspaceId, user_id: id, role_sid: role, status: "active" });
    cleanup.after(() => knex("users").where({ id }).del());
    return id;
  };
  await knex("workspace_memberships").insert({ workspace_id: workspaceId, user_id: userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const kim = await member("Kim", "member");
  const ann = await member("Ann", "member");
  const owner = { type: "person", id: String(userId), name: "Pat" };
  const salaries = await registry.createTable(owner, { key: "salaries", fields: [{ key: "label", type: "text" }, { key: "amount", type: "money" }] }, options);
  await registry.chooseAccess(owner, "salaries", { read: "people", change: "managers", people: [ann] }, options);
  const amount = salaries.fields.find((field) => field.key === "amount");
  const as = (id) => home.browser({ member: { userId: id, workspace, role: "member", permissions: [] } });
  const impact = (browser) => browser("GET", `/api/w/${workspace.slug}/app-data/fields/${amount.id}/impact`);
  const remove = (browser) => browser("POST", `/api/w/${workspace.slug}/app-data/fields/${amount.id}/remove`);

  // Kim may neither see nor change it; Ann may see it, so its impact, but not change it.
  for (const answer of [await impact(as(kim)), await remove(as(kim)), await remove(as(ann))]) {
    assert.deepEqual([answer.status, answer.body?.code], [403, "apps_table_private"], JSON.stringify(answer.body));
  }
  const seen = await impact(as(ann));
  assert.deepEqual([seen.status, seen.body], [200, {
    field: { id: amount.id, key: "amount", label: "Amount", obsolete: false },
    table: { key: "salaries", label: "Salaries" },
    calculated: [],
    uses: []
  }], "Ann sees what removing it would touch");
  assert.equal((await knex("app_fields").where({ id: amount.id }).first("obsolete_at")).obsolete_at, null, "the field is still there");

  // The home's owner may change it, and removes it.
  const done = await remove(home.browser({ member: { userId, workspace } }));
  assert.deepEqual([done.status, done.body], [200, { field: { id: amount.id, label: "Amount" }, table: { id: salaries.id, label: "Salaries" }, affected: [] }]);
  assert.notEqual((await knex("app_fields").where({ id: amount.id }).first("obsolete_at")).obsolete_at, null);
});
