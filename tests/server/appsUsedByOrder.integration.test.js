import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";

// The apps that use a table or a field, as a table's "Used by", an app's "Shares its data with …" and a field's
// removal card name them, come in name order, as the home's apps list does. An app's id is random, so an order the
// read leaves to the ids is the same on every read and still no order anyone can follow.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("the apps that use a table or a field come in name order, whatever their ids", async (context) => {
  const { knex, apps: capability, userId, workspaceId, options } = await appsHome(context, { slug: "apps-order" });
  const { registry, apps } = capability;
  const person = { type: "person", id: String(userId), name: "Pat" };
  const deals = await registry.createTable(person, { key: "deals", fields: [{ key: "title", type: "text" }] }, options);
  const title = deals.fields.find((field) => field.key === "title");
  const screen = { data: { all: { from: "deals" } }, content: [{ type: "table", rows: "=data.all", columns: [{ label: "Title", value: "=row.title" }], empty: "Nothing here yet." }] };
  const ids = [];
  for (const name of ["One", "Two", "Three"]) {
    const app = await apps.createApp(person, { name }, options);
    assert.deepEqual((await apps.saveDraft(person, app.slug, { home: "main", screens: { main: screen } }, "", options)).errors, []);
    ids.push(String(app.id));
  }
  // Named so that the database's id order is the reverse of their names'.
  const byId = await knex("apps").where({ workspace_id: workspaceId }).whereIn("id", ids).orderBy("id").pluck("id");
  for (const [index, name] of ["Zulu", "Mike", "Alpha"].entries()) await knex("apps").where({ id: byId[index] }).update({ name });

  const used = await apps.tablesUsed({}, options);
  assert.deepEqual(used.get(deals.id).map((app) => app.name), ["Alpha", "Mike", "Zulu"], "a table's Used by");
  const impact = await apps.fieldImpact(title.id, options);
  assert.deepEqual(impact.uses.map((use) => use.app), ["Alpha", "Mike", "Zulu"], "a field's removal card");
});
