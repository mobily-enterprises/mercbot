import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { createTableCatalog } from "../../packages/apps/src/server/tableCatalog.js";
import { buildAppTools } from "../../packages/bots/src/server/appTools.js";
import { buildBuilderTools } from "../../packages/bots/src/server/builderTools.js";
import { TABLE_ACTIONS } from "../../packages/bots/src/server/tableTools.js";

// Bots build on the shared tables (D-130), on the test database: any bot adds a shared table the home lacks, with the
// tables it links to, in one line and no card, and another bot reuses it; fields and one-to-one extensions wait for the
// person's yes on a card; nobody makes a second table for what a shared one is for; data_tables shows the links.

async function setup(context) {
  const home = await appsHome(context, { slug: "apps-table-tools" });
  const { registry, gate, watches, views } = appsParts(home);
  const apps = { registry, gate, watches, views, catalog: createTableCatalog({ registry, gate }) };
  const call = home.options;
  const botTools = (botId, name) => {
    const notes = [];
    const asked = [];
    const tools = buildAppTools({
      apps,
      directory: { findBot: async () => ({ name }) },
      call,
      botId,
      chatBotId: null,
      userId: String(home.userId),
      isBuilder: false,
      after: [],
      attempted: [],
      via: null,
      fileAt: async () => {
        throw new Error("No files here.");
      },
      postLead: async (text) => notes.push(text),
      attempt: async (actionId, input) => {
        asked.push({ actionId, input });
        return { status: "waiting_for_approval" };
      },
      scriptModel: async () => ({})
    });
    return { tools, notes, asked };
  };
  const run = (tool, input) => tool.execute(input, {});
  return { home, apps, call, botTools, run };
}

test("a bot adds a shared table with what it links to, in one line and no card, and another bot reuses it", async (context) => {
  const { apps, call, botTools, run } = await setup(context);
  const tess = botTools("1", "Tess");
  const added = await run(tess.tools.tableEnsure, { table: "tasks" });
  assert.equal(added.status, "added", JSON.stringify(added));
  assert.deepEqual(added.made, ["departments", "todo_lists", "organisations", "contacts", "todos"]);
  assert.deepEqual(tess.notes, ["Added the shared To-dos table, linked to Departments, To-do lists, Organisations and Contacts."]);
  assert.deepEqual(tess.asked, [], "no card");

  const max = botTools("2", "Max");
  const reused = await run(max.tools.tableEnsure, { table: "to-do list" });
  assert.deepEqual([reused.status, reused.made, max.notes], ["already here", [], []]);
  const shared = apps.catalog.entries().map((entry) => entry.key);
  assert.equal((await run(max.tools.tableEnsure, { table: "plants" })).error, `"plants" isn't a shared table. The shared tables are: ${shared.join(", ")}. A table of the home's own is the Builder's to make.`);
  const tables = (await apps.registry.loadTables(call)).filter((table) => !table.obsolete);
  assert.equal(tables.filter((table) => table.key === "todos").length, 1);

  // One that links on through others (Graphics to Events to Places to Place categories): each is made with it, first.
  const graphics = await run(max.tools.tableEnsure, { table: "graphics" });
  assert.deepEqual([graphics.made, max.notes], [["place_categories", "places", "events", "graphics"], ["Added the shared Graphics table, linked to Place categories, Places and Events."]]);
});

test("two bots ensuring the same shared table at once both answer it, and the home has it once", async (context) => {
  const { apps, call, botTools, run } = await setup(context);
  const [tess, max] = [botTools("1", "Tess"), botTools("2", "Max")];
  const answers = await Promise.all([run(tess.tools.tableEnsure, { table: "places" }), run(max.tools.tableEnsure, { table: "places" })]);
  assert.deepEqual(answers.map((answer) => [answer.error, answer.table]).sort(), [[undefined, "places"], [undefined, "places"]], JSON.stringify(answers));
  // Each table is made by one of them, whichever got there first; the other reuses it.
  assert.deepEqual(answers.flatMap((answer) => answer.made).sort(), ["place_categories", "places"]);
  const tables = (await apps.registry.loadTables(call)).filter((table) => !table.obsolete && table.key === "places");
  assert.equal(tables.length, 1);
});

test("fields and one-to-one extensions wait for the person's yes, then are made as the bot that asked", async (context) => {
  const { apps, call, botTools, run } = await setup(context);
  const tess = botTools("1", "Tess");
  await run(tess.tools.tableEnsure, { table: "contacts" });

  const extend = await run(tess.tools.tableExtend, { base: "contacts", key: "vip_details", label: "VIP details", fields: [{ key: "tier", type: "choice", choices: ["Gold"] }] });
  assert.equal(extend.status, "waiting_for_approval");
  assert.equal((await apps.registry.loadTables(call)).some((table) => table.key === "vip_details"), false, "nothing before the yes");
  const [{ actionId, input }] = tess.asked;
  assert.equal(actionId, "table_extend");
  assert.deepEqual(input.as, { type: "bot", id: "1", name: "Tess" });
  assert.equal(TABLE_ACTIONS.table_extend.question(input), "Shall I add a \"VIP details\" table that holds more about each record of Contacts, with Tier?");
  assert.equal(TABLE_ACTIONS.table_extend.alwaysAsks, true);
  const made = await TABLE_ACTIONS.table_extend.run({ apps, call }, input);
  assert.deepEqual([made.result.table, made.body.detail], ["vip_details", "Added the table \"VIP details\", one row per record of Contacts."]);
  const asTess = { options: call, actor: input.as, via: { kind: "chat" } };
  const ann = await apps.gate.create(asTess, "contacts", { name: "Ann" });
  await apps.gate.create(asTess, "vip_details", { contact: ann.id, tier: "Gold" });
  await assert.rejects(apps.gate.create(asTess, "vip_details", { contact: ann.id }), { code: "apps_link_unique_taken" });

  assert.equal(
    (await run(tess.tools.tableExtend, { base: "contacts", key: "clients" })).error,
    "\"clients\" is what the shared Contacts table (\"contacts\") is for: add it with table_ensure, then add any fields it lacks with table_field_add, or a one-to-one extension with table_extend. Never make a second table for it."
  );
  assert.equal(tess.asked.length, 1, "a shared table's name is refused before any card");

  await run(tess.tools.tableFieldAdd, { table: "contacts", field: { key: "shoe_size", type: "number" } });
  const fieldInput = tess.asked[1].input;
  assert.equal(tess.asked[1].actionId, "table_field_add");
  // The card names the field as it will be called ("Shoe size"), and its kind in words, never the key or the type's code.
  assert.equal(TABLE_ACTIONS.table_field_add.question(fieldInput), "Shall I add a \"Shoe size\" field (number) to Contacts?");
  assert.equal(
    TABLE_ACTIONS.table_field_add.question({ table: "contacts", tableName: "Contacts", field: { key: "notes", type: "longtext" } }),
    "Shall I add a \"Notes\" field (long text) to Contacts?"
  );
  const added = await TABLE_ACTIONS.table_field_add.run({ apps, call }, fieldInput);
  assert.deepEqual([added.result.field, added.body.detail], ["shoe_size", "Added the field \"Shoe size\" to Contacts."]);
  assert.equal((await run(tess.tools.tableFieldAdd, { table: "contacts", field: { key: "email", type: "email" } })).error, 'Contacts already has a field "email".');
  const history = await apps.gate.tableFor("contacts", call);
  assert.ok(history.table.fields.some((field) => field.key === "shoe_size"));
});

test("shared tables and the Builder", async (context) => {
  const { apps, call, botTools, run } = await setup(context);
  const builder = buildBuilderTools({
    apps,
    call,
    actor: async () => ({ type: "bot", id: "9", name: "Builder" }),
    ctx: async () => ({ options: call, actor: { type: "bot", id: "9", name: "Builder" }, via: { kind: "chat" } }),
    failed: (error) => ({ error: error.message }),
    after: [],
    scriptModel: async () => ({})
  });
  const useInstead = (name, label, key) => `"${name}" is what the shared ${label} table ("${key}") is for: add it with table_ensure, then add any fields it lacks ` +
    "with table_field_add, or a one-to-one extension with table_extend. Never make a second table for it.";
  await context.test("the Builder can't make a second table for what a shared one is for, and makes one of the home's own", async () => {
    for (const [key, label, said] of [["clients", undefined, useInstead("clients", "Contacts", "contacts")], ["my_jobs", "Tasks", useInstead("Tasks", "To-dos", "todos")], ["venue", undefined, useInstead("venue", "Places", "places")]]) {
      const refused = await run(builder.tableCreate, { key, label, fields: [{ key: "name", type: "text" }] });
      assert.equal(refused.error, said, key);
    }
    assert.equal((await run(builder.tableCreate, { key: "bills", fields: [{ key: "title", type: "text" }] })).status, "created");
  });

  await context.test("data_tables shows every link and extension, and the shared tables left to add", async () => {
    const tess = botTools("1", "Tess");
    await run(tess.tools.tableEnsure, { table: "crm_contacts" });
    await run(tess.tools.tableEnsure, { table: "deals" });
    const listed = await run(tess.tools.dataTables, {});
    const of = (key) => listed.tables.find((table) => table.table === key);
    assert.deepEqual(of("contacts").linksTo, ["organisations"]);
    assert.deepEqual(of("contacts").linkedFrom, ["deals"]);
    assert.deepEqual(of("contacts").extendedBy, ["crm_contacts"]);
    assert.deepEqual(of("organisations").linkedFrom.sort(), ["contacts", "deals"]);
    const inHome = new Set(listed.tables.map((table) => table.table));
    assert.deepEqual(listed.sharedTablesToAdd.map((entry) => entry.table), apps.catalog.entries().map((entry) => entry.key).filter((key) => !inHome.has(key)));
    assert.deepEqual(listed.sharedTablesToAdd.find((entry) => entry.table === "todos").alsoCalled, ["tasks", "actions", "jobs", "to-do list", "todo list", "action items"]);
  });
});
