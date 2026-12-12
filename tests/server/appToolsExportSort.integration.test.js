import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { appsHome, botDirectoryOf } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { tempFolder } from "../support/tempFolder.mjs";
import { buildAppTools } from "../../packages/bots/src/server/appTools.js";

// A bot's data_export (D-183) and data_query's sort (D-140) on a real home's table, through the data gate as the bot: an
// export left without a path goes into the chat's exports folder, named after its table and the minute it was made; one
// given a path that isn't a .csv is refused and nothing is written; a sort by a calculated field that isn't arithmetic
// over numbers is refused.

test("a bot's export and sort on a home's table", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const records = botDirectoryOf(knex);
  const home = await appsHome(cleanup, { slug: "apps-export-sort", knex, records });
  const { apps, userId, workspaceId, options: call } = home;
  const [bot] = await knex("bots").insert({ made_by: userId, workspace_id: workspaceId, name: "Builder", color: "#1E86FC" }).returning("id");
  cleanup.after(() => knex("bots").where({ id: bot.id }).del());

  // The bot's files: a folder of this test's own, written by path as the file store writes them.
  const dir = await tempFolder(cleanup, "apps-export-");
  const real = (wanted) => path.join(dir, wanted.replace(/^\/files\//u, ""));
  const written = [];
  const tools = buildAppTools({
    apps, directory: records.directory, call, botId: String(bot.id), chatBotId: null, userId, isBuilder: true,
    skillsRead: new Set(["Building apps"]), after: [], attempted: [], via: null, postLead: async () => {}, attempt: async () => ({}),
    fileAt: async () => {
      throw new Error("no file is read here");
    },
    writeFile: async (wanted, text) => {
      written.push(wanted);
      await mkdir(path.dirname(real(wanted)), { recursive: true });
      await writeFile(real(wanted), text);
    }
  });
  const run = (tool, input) => tool.execute(input, {});
  const made = await run(tools.tableCreate, {
    key: "suppliers",
    fields: [{ key: "name", type: "text", required: true }, { key: "label", type: "text", formula: '=name + "!"' }]
  });
  assert.equal(made.status, "created", JSON.stringify(made));
  const acme = await run(tools.dataCreate, { table: "suppliers", values: { name: "Acme" } });
  assert.equal(acme.status, "added", JSON.stringify(acme));

  await context.test("an export given no path goes into the chat's exports folder, named after its table and the minute it was made", async (inner) => {
    inner.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-06-01T09:30:45.000Z") });
    let exported;
    try {
      exported = await run(tools.dataExport, { table: "suppliers" });
    } finally {
      inner.mock.timers.reset();
    }
    assert.deepEqual([exported, written], [
      { status: "exported", path: "/files/chat/exports/suppliers-2026-06-01-09-30.csv", rows: 1 },
      ["/files/chat/exports/suppliers-2026-06-01-09-30.csv"]
    ]);
    assert.equal(await readFile(real(exported.path), "utf8"), `id,name,label\n${acme.record.id},Acme,Acme!\n`);
  });

  await context.test("an export to a path that isn't a .csv is refused, and nothing is written", async () => {
    written.length = 0;
    assert.deepEqual(await run(tools.dataExport, { table: "suppliers", path: "/files/chat/suppliers.txt" }), {
      error: "An export is a .csv file: give a path ending in .csv."
    });
    assert.deepEqual(written, []);
  });

  await context.test("a sort by a calculated text field is refused", async () => {
    assert.deepEqual(await run(tools.dataQuery, { table: "suppliers", sort: "-label" }), { error: "\"label\" is calculated, so records can't be sorted by it." });
  });
});
