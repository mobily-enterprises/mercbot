import assert from "node:assert/strict";
import test from "node:test";
import { buildTableTools } from "../../packages/bots/src/server/tableTools.js";

// table_ensure's one line in the chat (D-130) when the home already has the table asked for but not every table it links
// to: the catalog makes only those, and the line names them as what the table links to. The catalog and registry answer
// as tableCatalog.js does for such a home (appsTableTools.integration.test.js drives the real ones for a new table).
function tools({ made, tables }) {
  const notes = [];
  const contacts = {
    key: "contacts",
    label: "Contacts",
    fields: [{ key: "name", type: "text" }, { key: "fax", type: "text", obsolete: true }, { key: "organisation", type: "link" }]
  };
  const apps = {
    catalog: {
      match: (name) => (name === "contacts" ? "contacts" : null),
      entries: () => [{ key: "contacts" }],
      ensureTable: async () => ({ table: contacts, made })
    },
    registry: { loadTables: async () => tables }
  };
  const built = buildTableTools({
    apps,
    call: {},
    actor: async () => ({ type: "bot", id: "1", name: "Tess" }),
    ctx: async () => ({}),
    failed: (error) => ({ error: error.message }),
    postLead: async (text) => notes.push(text),
    attempt: async () => ({ status: "waiting_for_approval" })
  });
  return { ...built, notes };
}

test("a table already here whose linked table was missing says the linked one was added, which the table links to", async () => {
  const { tableEnsure, notes } = tools({
    made: ["organisations"],
    tables: [{ key: "organisations", label: "Organisations" }, { key: "contacts", label: "Contacts" }]
  });
  const answer = await tableEnsure.execute({ table: "contacts" }, {});
  assert.deepEqual(notes, ["Added the shared Organisations table, which Contacts links to."]);
  assert.deepEqual(answer, {
    status: "added",
    table: "contacts",
    made: ["organisations"],
    fields: [{ name: "name", type: "text" }, { name: "organisation", type: "link" }]
  });
});

test("two linked tables added for a table already here are named together, as tables", async () => {
  const { tableEnsure, notes } = tools({
    made: ["departments", "organisations"],
    tables: [{ key: "departments", label: "Departments" }, { key: "organisations", label: "Organisations" }, { key: "old", label: "Old", obsolete: true }]
  });
  await tableEnsure.execute({ table: "contacts" }, {});
  assert.deepEqual(notes, ["Added the shared Departments and Organisations tables, which Contacts links to."]);
});
