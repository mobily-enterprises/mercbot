import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { addMember, ownerMember } from "../support/homeMembers.mjs";

// Removing a field changes a table (D-35), so on a private table (D-138) it is for whom its owners let change it, and its
// impact, which names the table's apps and labels, for whom may read it: everyone else is refused at both routes.

test("a field of a private table is removed, and its impact shown, only to whom may change it", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-field-private" });
  const { knex, userId, workspace, options, apps: { registry } } = home;
  await ownerMember(home);
  const kim = await addMember(home, cleanup, "Kim", "member");
  const ann = await addMember(home, cleanup, "Ann", "member");
  const owner = { type: "person", id: String(userId), name: "Pat" };
  const salaries = await registry.createTable(owner, { key: "salaries", fields: [{ key: "label", type: "text" }, { key: "amount", type: "money" }] }, options);
  await registry.chooseAccess(owner, "salaries", { read: "people", change: "managers", people: [ann] }, options);
  const amount = salaries.fields.find((field) => field.key === "amount");
  const as = (id) => home.browser({ member: { userId: id, workspace, role: "member", permissions: [] } });
  const impact = (browser) => browser("GET", `/api/w/${workspace.slug}/app-data/fields/${amount.id}/impact`);
  const remove = (browser) => browser("POST", `/api/w/${workspace.slug}/app-data/fields/${amount.id}/remove`);

  // Kim may neither see nor change it; Ann may see it, so its impact, but not change it.
  const refused = (error) => [403, { code: "apps_table_private", error, params: { table: "Salaries" } }];
  const said = (answer) => [answer.status, answer.body];
  assert.deepEqual(said(await impact(as(kim))), refused("Salaries is private: you can't see it."), "Kim may not see it");
  assert.deepEqual(said(await remove(as(kim))), refused("Salaries is private: you can't change it."), "Kim may not change it");
  assert.deepEqual(said(await remove(as(ann))), refused("Salaries is private: you can't change it."), "Ann may see it, not change it");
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
