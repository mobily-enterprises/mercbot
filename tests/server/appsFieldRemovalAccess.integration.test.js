import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { addMember, ownerMember } from "../support/homeMembers.mjs";

// Removing a field changes a table (D-35), so on a private table (D-138) it is for whom its owners let change it, and its
// impact, which names the table's apps and labels, for whom may read it: everyone else is refused at both routes.

/**
 * A home of its own (`slug`) with the private table Salaries, which Ann may read and only its managers change, and Kim,
 * another member, may not read; the Amount field's impact and removal through their routes, as someone.
 */
async function privateSalaries(context, slug) {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug });
  const { userId, workspace, options, apps: { registry } } = home;
  await ownerMember(home);
  const kim = await addMember(home, cleanup, "Kim", "member");
  const ann = await addMember(home, cleanup, "Ann", "member");
  const owner = { type: "person", id: String(userId), name: "Pat" };
  const salaries = await registry.createTable(owner, { key: "salaries", fields: [{ key: "label", type: "text" }, { key: "amount", type: "money" }] }, options);
  await registry.chooseAccess(owner, "salaries", { read: "people", change: "managers", people: [ann] }, options);
  const amount = salaries.fields.find((field) => field.key === "amount");
  const as = (id) => home.browser({ member: { userId: id, workspace, role: "member", permissions: [] } });
  const said = (answer) => answer.then(({ status, body }) => [status, body]);
  return {
    home, salaries, amount, kim: as(kim), ann: as(ann), owner: home.browser({ member: { userId, workspace } }),
    impact: (browser) => said(browser("GET", `/api/w/${workspace.slug}/app-data/fields/${amount.id}/impact`)),
    remove: (browser) => said(browser("POST", `/api/w/${workspace.slug}/app-data/fields/${amount.id}/remove`)),
    removed: async () => (await home.knex("app_fields").where({ id: amount.id }).first("obsolete_at")).obsolete_at !== null
  };
}

const refused = (error) => [403, { code: "apps_table_private", error, params: { table: "Salaries" } }];

test("a member who may not read a private table is refused its field's impact and its removal", async (context) => {
  const { kim, impact, remove, removed } = await privateSalaries(context, "apps-field-private-kim");
  assert.deepEqual(await impact(kim), refused("Salaries is private: you can't see it."));
  assert.deepEqual(await remove(kim), refused("Salaries is private: you can't change it."));
  assert.equal(await removed(), false, "the field is still there");
});

test("a member who may read a private table but not change it is refused its field's removal", async (context) => {
  const { ann, remove, removed } = await privateSalaries(context, "apps-field-private-ann");
  assert.deepEqual(await remove(ann), refused("Salaries is private: you can't change it."));
  assert.equal(await removed(), false, "the field is still there");
});

test("a member who may read a private table sees what removing its field would touch", async (context) => {
  const { ann, amount, impact } = await privateSalaries(context, "apps-field-private-impact");
  assert.deepEqual(await impact(ann), [200, {
    field: { id: amount.id, key: "amount", label: "Amount", obsolete: false },
    table: { key: "salaries", label: "Salaries" },
    calculated: [],
    uses: []
  }]);
});

test("the home's owner removes a field of a private table", async (context) => {
  const { owner, amount, salaries, remove, removed } = await privateSalaries(context, "apps-field-private-owner");
  assert.deepEqual(await remove(owner), [200, { field: { id: amount.id, label: "Amount" }, table: { id: salaries.id, label: "Salaries" }, affected: [] }]);
  assert.equal(await removed(), true);
});
