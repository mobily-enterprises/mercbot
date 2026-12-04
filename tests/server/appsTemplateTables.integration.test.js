import assert from "node:assert/strict";
import test from "node:test";
import { useTemplate } from "../../packages/apps/src/server/templates.js";
import { appsHome } from "../support/appsHome.mjs";

// What installing makes of a template's tables (templates.js prepareTables), read once for the install: a table the home
// lacks is made, one it has gets the fields it lacks, and a template from the repository (D-216) that names a table twice
// has it made once, the second completing it.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const NOTES = Object.freeze({
  home: "list",
  screens: { list: { data: { all: { from: "notes" } }, content: [{ type: "list", rows: "=data.all", title: "=row.title", empty: "No notes." }] } }
});

test("a template naming a table twice makes it once, with the fields of both", async (context) => {
  const home = await appsHome(context, { slug: "template-tables-twice" });
  const ctx = home.ctx({ type: "person", id: home.userId, name: "Pat" });
  useTemplate({
    key: "twice_notes",
    name: "Twice notes",
    definition: NOTES,
    tables: [
      { key: "notes", fields: [{ key: "title", type: "text" }] },
      { key: "notes", fields: [{ key: "title", type: "text" }, { key: "body", type: "text" }] }
    ]
  });
  const installed = await home.apps.installTemplate(ctx, "twice_notes", {});
  assert.deepEqual(installed.errors, []);
  const notes = (await home.apps.registry.loadTables(home.options)).filter((table) => table.key === "notes");
  assert.deepEqual(notes.map((table) => table.fields.map((field) => field.key)), [["title", "body"]]);
});
