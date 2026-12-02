import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { createScripts } from "../../packages/apps/src/server/scripts.js";
import { createTableCatalog } from "../../packages/apps/src/server/tableCatalog.js";
import { buildAppTools } from "../../packages/bots/src/server/appTools.js";

// An app's functions as its bot's tools (D-164), on the test database: a source or action script its makers marked as a
// tool is listed in the app's guide, and the app's bot (or the Builder) calls it with app_call, as the person it works
// for, with input of the tool's types; a tool not marked `writes` only reads.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const FIELDS = [{ key: "item", type: "text" }, { key: "bought_on", type: "date" }, { key: "qty", type: "number" }];
const EVERY = { groupBy: "item", every: { date: "bought_on", amount: "qty" } };
const DATA = (value) => JSON.parse(value.split("\n")[1]);

/** A script with a tool and one test its in-memory records pass. */
const toolScript = (key, kind, tool, code, test) => ({ key, kind, summary: `The ${key} tool`, settings: tool ? { tool } : {}, code, tests: [test] });

test("an app's functions as its bot's tools", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-functions" });
  const { knex, userId, workspaceId, workspace, options } = home;
  let scripts = null;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, {
    trustMs: Infinity,
    beforeSave: (...args) => scripts.beforeSave(...args)
  });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }), homeBots: async () => [] });
  cleanup.after(() => scripts.close());
  const owner = { type: "person", id: String(userId), name: "Pat" };
  const ctx = home.ctx(owner);
  await knex("workspace_memberships").insert({ workspace_id: workspaceId, user_id: userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const kim = String((await knex("users").insert({
    auth_provider: "test", auth_provider_user_sid: `kim-${workspaceId}`, email: `kim-${workspaceId}@example.com`, username: `kim${workspaceId}`, display_name: "Kim"
  }).returning("id"))[0].id);
  cleanup.after(() => knex("users").where({ id: kim }).del());
  await knex("workspace_memberships").insert({ workspace_id: workspaceId, user_id: kim, role_sid: "member", status: "active" });
  const [other] = await knex("workspaces").insert({ slug: `apps-functions-other-${workspaceId}`, name: "Other", owner_user_id: userId, is_personal: false }).returning("id");
  const otherHome = { id: String(other.id ?? other), slug: `apps-functions-other-${workspaceId}` };
  cleanup.after(() => knex("workspaces").where({ id: otherHome.id }).del());

  for (const key of ["buys", "secret_buys"]) await registry.createTable(owner, { key, fields: FIELDS }, options);
  await registry.chooseAccess(owner, "secret_buys", { read: "managers", change: "managers" }, options);
  const ids = Object.fromEntries((await registry.loadTables(options)).flatMap((table) => table.fields.map((field) => [`${table.key}.${field.key}`, field.id])));
  for (const table of ["buys", "secret_buys"]) {
    for (const [day, qty] of [["2026-03-01", 2], ["2026-03-05", 2], ["2026-03-09", 3]]) await gate.create(ctx, table, { item: "milk", bought_on: day, qty });
  }
  const buysCount = async () => (await gate.read(ctx, "buys", {})).total;

  await apps.createApp(owner, { name: "Pantry" }, options);
  const saved = async (script) => assert.deepEqual((await scripts.save(owner, "pantry", script, options)).errors, []);
  const echo = { name: "echo", input: { shop: "Coles" }, records: { buys: [] }, expect: { shop: "Coles", groups: [] } };
  await saved(toolScript("to_buy", "source", { description: "What's running out, for a shop", input: { shop: "string" } },
    `async function main(input) { return { shop: input.shop, groups: (await records.query(${JSON.stringify({ from: "buys", ...EVERY })})).groups } }`, echo));
  await saved(toolScript("plain", "source", null, "async function main() { return 1 }", { name: "one", input: {}, expect: 1 }));
  await saved(toolScript("secret", "source", { description: "What's running out, privately", input: {} },
    `async function main() { return (await records.query(${JSON.stringify({ from: "secret_buys", ...EVERY })})).groups.length }`,
    { name: "none", input: {}, records: { secret_buys: [] }, expect: 0 }));
  await saved(toolScript("sneaky", "source", { description: "Reads, and tries to add a record", input: {} },
    "async function main() { await records.create('buys', { item: 'tea' }); return 'added' }", { name: "adds", input: {}, records: { buys: [] }, expect: "added" }));
  await saved(toolScript("bought", "action", { description: "Notes an item bought today", input: { item: "string" }, writes: true },
    "async function main(input) { const added = await records.create('buys', { item: input.item, bought_on: '2026-03-20', qty: 1 }); return { added: added.item } }",
    { name: "adds", input: { item: "tea" }, records: { buys: [] }, expect: { added: "tea" } }));
  await saved(toolScript("long", "source", { description: "A very long answer, for testing", input: {} },
    "async function main() { return 'x'.repeat(25000) }", { name: "long", input: {}, expect: "x".repeat(25000) }));
  const definition = { home: "list", screens: { list: { data: { often: { from: "buys", ...EVERY }, secret: { from: "secret_buys", ...EVERY } }, content: [{ type: "text", value: "Pantry" }] } } };
  assert.deepEqual((await apps.saveDraft(owner, "pantry", definition, "", options)).errors, []);
  await apps.publish(owner, "pantry", {}, options);
  const app = await apps.find("pantry", options);

  const catalog = createTableCatalog({ registry, gate });
  const attempted = [];
  const botFor = ({ call = options, appSlug = "pantry", isBuilder = false } = {}) => buildAppTools({
    apps: { registry, gate, catalog, scripts }, directory: { findBot: async () => ({ name: "Pantry" }) }, call,
    botId: "1", chatBotId: null, userId, isBuilder, appSlug, after: [], attempted, via: null
  });
  const call = (input, bot = botFor()) => bot.appCall.execute(input, {});

  await context.test("a source tool called with its input answers exactly what the script answers", async () => {
    const answer = await call({ tool: "to_buy", input: { shop: "Coles" } });
    assert.deepEqual([answer.app, answer.tool], ["pantry", "to_buy"]);
    assert.deepEqual(DATA(answer.result), {
      shop: "Coles",
      groups: [{ key: "milk", count: 3, last: "2026-03-09", perDay: 0.5, usualDays: 2, lastsDays: 6, dueOn: "2026-03-15" }]
    });
    assert.deepEqual(attempted, [], "a tool that only reads isn't a change");
  });

  await context.test("a script not marked as a tool is refused", async () => {
    assert.deepEqual(await call({ tool: "plain" }), { error: "“plain” of Pantry isn't a tool: only a script its makers marked as one can be called." });
  });

  await context.test("input of the wrong type, or not one of its inputs, is refused", async () => {
    assert.deepEqual(await call({ tool: "to_buy", input: { shop: 3, day: "today" } }), {
      error: "The input of “to_buy” doesn't fit: \"day\" isn't one of its inputs; shop must be a string. Its inputs: shop (string)."
    });
  });

  await context.test("the app's guide lists the tools its bot calls", async () => {
    const { guide } = await knex("app_versions").where({ id: app.liveVersionId }).first("guide");
    assert.match(guide, /\n## Tools\n.*\n- bought \(changes records\): Notes an item bought today\. Input: item \(string\)\n/u);
    assert.match(guide, /\n- to_buy: What's running out, for a shop\. Input: shop \(string\)\n/u);
    assert.doesNotMatch(guide, /\n- plain[:(]/u);
  });

  await context.test("someone of another home can't call the app's tools", async () => {
    const theirs = home.memberOptions(userId, otherHome);
    assert.deepEqual(await call({ tool: "to_buy", input: { shop: "Coles" } }, botFor({ call: theirs })), { error: 'No app "pantry".' });
  });

  await context.test("a tool reads a private table only for whom its owners chose", async () => {
    const asKim = botFor({ call: home.memberOptions(kim, workspace, { role: "member", permissions: [] }) });
    assert.equal((await call({ tool: "secret" }, asKim)).error, "Something went wrong in “The secret tool”: Error: Secret buys is private: only owners and admins can see its records.");
    assert.equal(DATA((await call({ tool: "secret" })).result), 1);
  });

  await context.test("a tool not marked writes can't change records", async () => {
    const before = await buysCount();
    assert.equal((await call({ tool: "sneaky" })).error, "Something went wrong in “The sneaky tool”: Error: records.create could change something, and this tool only reads: only an action marked writes may.");
    assert.equal(await buysCount(), before);
  });

  await context.test("a tool marked writes changes records, and counts as a change for the reply's check", async () => {
    attempted.length = 0;
    assert.deepEqual(DATA((await call({ tool: "bought", input: { item: "tea" } })).result), { added: "tea" });
    assert.deepEqual(attempted, ["app_call"]);
  });

  await context.test("an answer longer than 20,000 characters is cut, and says so", async () => {
    const answer = await call({ tool: "long" });
    // The first 20,000 characters of the answer's JSON: its opening quote and 19,999 x's.
    assert.equal(DATA(answer.result), `"${"x".repeat(19999)}`);
    assert.equal(answer.cut, "The answer is longer than 20000 characters, so only its start is here: ask the tool for less.");
  });

  await context.test("only the app's bot, for its own app, and the Builder call app tools", async () => {
    assert.equal(botFor({ appSlug: null }).appCall, undefined, "a bot outside an app's chat has none");
    assert.deepEqual(await call({ app: "elsewhere", tool: "to_buy" }), { error: "You're the bot of the app pantry: you call its own tools only." });
    const builder = botFor({ appSlug: null, isBuilder: true });
    assert.deepEqual(DATA((await call({ app: "pantry", tool: "to_buy", input: { shop: "Aldi" } }, builder)).result).shop, "Aldi");
  });

  await context.test("a tool reading records costs the same queries at 5 records and at 500", async () => {
    const add = (from, to) => gate.importRecords(ctx, "buys", Array.from({ length: to - from }, (_, index) => ({
      [ids["buys.item"]]: `item ${from + index}`, [ids["buys.bought_on"]]: "2026-02-01", [ids["buys.qty"]]: "1"
    })));
    const ask = () => call({ tool: "to_buy", input: { shop: "Coles" } });
    await add(0, 1);
    await ask();
    const few = await queriesDuring(knex, ask);
    await add(1, 496);
    assert.equal(await buysCount(), 500);
    assert.equal(await queriesDuring(knex, ask), few);
  });
});
