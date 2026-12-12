import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { buildAppTools } from "../../packages/bots/src/server/appTools.js";
import { botGateCtx, createBulkData } from "../../packages/bots/src/server/bulkData.js";

// What a bot's table tools answer (D-35, D-145, D-183) on a home's real tables: the Builder's field_checks and
// field_rename, and their refusal of a field the table hasn't; data_tables marking a table that's each person's own; and
// the three refusals of an import's file before any row is read: not a CSV, no column a field, a required field's column
// missing.

test("a bot's table tools answer in words on the home's tables", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const records = await startBotRecords(knex, cleanup);
  const { apps, userId, workspaceId: homeId, options: call } = await appsHome(cleanup, { slug: "bot-table-answers", knex, records });
  const { registry } = apps;
  const [bot] = await knex("bots").insert({ made_by: userId, workspace_id: homeId, name: "Tess", color: "#1E86FC" }).returning("id");
  const botId = String(bot.id);
  cleanup.after(() => knex("bots").where({ id: botId }).del());
  const run = (tool, input) => tool.execute(input, {});
  // Tess as the home's Builder, its guide read in this reply.
  const builder = buildAppTools({
    apps, directory: records.directory, call, botId, via: null, postLead: async () => {}, attempt: async () => ({ status: "waiting_for_approval" }),
    conversationId: null, userId: null, isBuilder: true, skillsRead: new Set(["Building apps"]), after: [], attempted: []
  });
  const owner = { type: "person", id: String(userId), name: "Pat" };
  await registry.createTable(owner, { key: "suppliers", fields: [{ key: "name", type: "text", required: true }, { key: "status", type: "choice", choices: ["Active", "Paused"] }] }, call);
  await registry.createTable(owner, { key: "scores", personal: true, fields: [{ key: "game", type: "text" }] }, call);
  const suppliersNow = async () => (await registry.loadTables(call)).find((table) => table.key === "suppliers");

  await context.test("field_checks changes a field's checks and says records already saved keep their values", async () => {
    assert.deepEqual(await run(builder.fieldChecks, { table: "suppliers", field: "name", unique: true }), {
      status: "changed",
      field: "name",
      checks: { required: true, unique: true },
      note: "Records already saved keep their values; each is checked when it's next saved."
    });
    assert.deepEqual((await suppliersNow()).fields.find((field) => field.key === "name").options, { required: true, unique: true });
  });

  await context.test("field_checks of a field the table hasn't names the table and the field", async () => {
    assert.deepEqual(await run(builder.fieldChecks, { table: "suppliers", field: "nope", unique: true }), { error: 'suppliers has no field "nope".' });
  });

  await context.test("field_rename of a field the table hasn't names the table and the field, and renames nothing", async () => {
    assert.deepEqual(await run(builder.fieldRename, { table: "suppliers", field: "nope", label: "Nope" }), { error: 'suppliers has no field "nope".' });
    assert.deepEqual((await suppliersNow()).fields.filter((field) => !field.obsolete).map((field) => [field.key, field.label]), [["name", "Name"], ["status", "Status"]]);
  });

  const bulk = createBulkData({ apps, ctx: botGateCtx({ directory: records.directory, call, botId }).ctx, call });

  await context.test("data_tables marks a table that's each person's own, and no other", async () => {
    const { tables } = await bulk.tables();
    assert.deepEqual(tables.map((table) => [table.table, table.personal ?? null]), [
      ["suppliers", null],
      ["scores", "each person's own: you see and change only the records of the person you work for, and what you add is theirs"]
    ]);
  });

  const suppliers = async () => (await apps.gate.read(await botGateCtx({ directory: records.directory, call, botId }).ctx(), "suppliers", { page: { size: 10 } })).total;

  await context.test("an import of a text that isn't a CSV is refused, saying why, and adds nothing", async () => {
    await assert.rejects(bulk.importCsv({ table: "suppliers", csv: 'name\n"Acme' }), {
      status: 400,
      message: "That isn't a CSV file this can read: Quote Not Closed: the parsing is finished with an opening quote at line 2"
    });
    assert.equal(await suppliers(), 0);
  });

  await context.test("an import whose columns are none of the table's fields is refused, saying to name them as data_tables does", async () => {
    await assert.rejects(bulk.importCsv({ table: "suppliers", csv: "company,phone\nAcme,555" }), {
      status: 400,
      message: "No column of the file is a field of suppliers: name them as data_tables lists them."
    });
    assert.equal(await suppliers(), 0);
  });

  await context.test("an import with no column for a field every record needs is refused, naming it", async () => {
    await assert.rejects(bulk.importCsv({ table: "suppliers", csv: "status\nActive" }), {
      status: 400,
      message: "The file has no column for name, which every record needs."
    });
    assert.equal(await suppliers(), 0);
  });
});
