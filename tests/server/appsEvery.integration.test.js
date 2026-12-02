import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { queriesDuring, statementsDuring } from "../support/queryCount.mjs";
import { __testables as anyapiTestables } from "../../packages/apps/src/server/anyapi.js";
import { createRuntime } from "../../packages/apps/src/server/runtime.js";
import { createScripts } from "../../packages/apps/src/server/scripts.js";

// How often something runs out, in the apps' data queries (D-164), on the test database: worked out in one statement
// for a screen and a script alike, through the data gate, so a script's grouped query reaches only its home's records,
// only the tables its app uses, only what its person may read, and never writes.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const { tenantOf } = anyapiTestables;
const FIELDS = [{ key: "item", type: "text" }, { key: "bought_on", type: "date" }, { key: "qty", type: "number" }];
const EVERY = { groupBy: "item", every: { date: "bought_on", amount: "qty" } };
// Milk: 2 cartons, 2 more four days on, 3 four days later: 0.5 a day, so the 3 last 6 days. Eggs: 12, then 12 sixteen
// days on: 0.75 a day, so the 12 last 16 days. Rice: bought once, nothing to go by.
const BOUGHT = [
  ["milk", "2026-03-01", 2], ["milk", "2026-03-05", 2], ["milk", "2026-03-09", 3], ["milk", null, 5],
  ["eggs", "2026-03-01", 12], ["eggs", "2026-03-17", 12],
  ["rice", "2026-03-03", 1],
  // One odd record never takes the list down: a last amount of a billion lasts the bound, 36,500 days; amounts past a
  // million billion count as that, so the sums stay numbers.
  ["salt", "2026-03-01", 1], ["salt", "2026-03-03", 1e9],
  ["sugar", "2026-03-01", 1.5e308], ["sugar", "2026-03-05", 1.5e308]
];
const EXPECTED = [
  { key: "sugar", count: 2, last: "2026-03-05", perDay: 2.5e14, usualDays: 1 / 2.5e14, lastsDays: 4, dueOn: "2026-03-09" },
  { key: "milk", count: 3, last: "2026-03-09", perDay: 0.5, usualDays: 2, lastsDays: 6, dueOn: "2026-03-15" },
  { key: "eggs", count: 2, last: "2026-03-17", perDay: 0.75, usualDays: 1 / 0.75, lastsDays: 16, dueOn: "2026-04-02" },
  { key: "salt", count: 2, last: "2026-03-03", perDay: 0.5, usualDays: 2, lastsDays: 36500, dueOn: "2126-02-07" },
  { key: "rice", count: 1, last: "2026-03-03", perDay: null, usualDays: null, lastsDays: null, dueOn: null }
];

/** A source script answering its records.query `ask`, with a test its in-memory records pass. */
const querying = (key, ask) => ({
  key,
  kind: "source",
  summary: `How often, from ${ask.from}`,
  code: `async function main() { return await records.query(${JSON.stringify(ask)}) }`,
  tests: [{
    name: "two days apart",
    records: { [ask.from]: [{ item: "a", bought_on: "2026-01-01", qty: 1 }, { item: "a", bought_on: "2026-01-03", qty: 1 }] },
    expect: { groups: [{ key: "a", count: 2, last: "2026-01-03", perDay: 0.5, usualDays: 2, lastsDays: 2, dueOn: "2026-01-05" }], capped: false }
  }]
});

test("how often something runs out, in the data queries", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-every" });
  const { knex, userId, workspaceId, workspace, options } = home;
  let scripts = null;
  const { resources, repository, registry, gate, apps, practices, systemContext, roleOf } = appsParts(home, {
    trustMs: Infinity,
    beforeSave: (...args) => scripts.beforeSave(...args)
  });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }), homeBots: async () => [] });
  cleanup.after(() => scripts.close());
  const runtime = createRuntime({ apps, gate, scripts, practices });
  const owner = { type: "person", id: String(userId), name: "Pat" };
  const ctx = home.ctx(owner);
  await knex("workspace_memberships").insert({ workspace_id: workspaceId, user_id: userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const kim = String((await knex("users").insert({
    auth_provider: "test", auth_provider_user_sid: `kim-${workspaceId}`, email: `kim-${workspaceId}@example.com`, username: `kim${workspaceId}`, display_name: "Kim"
  }).returning("id"))[0].id);
  cleanup.after(() => knex("users").where({ id: kim }).del());
  await knex("workspace_memberships").insert({ workspace_id: workspaceId, user_id: kim, role_sid: "member", status: "active" });
  const kimOptions = home.memberOptions(kim, workspace, { role: "member", permissions: [] });

  for (const key of ["buys", "stock", "secret_buys", "other"]) await registry.createTable(owner, { key, fields: FIELDS }, options);
  await registry.chooseAccess(owner, "secret_buys", { read: "managers", change: "managers" }, options);
  const ids = Object.fromEntries((await registry.loadTables(options)).flatMap((table) => table.fields.map((field) => [`${table.key}.${field.key}`, field.id])));
  for (const table of ["buys", "secret_buys", "other"]) {
    for (const [item, day, qty] of BOUGHT) await gate.create(ctx, table, { item, bought_on: day, qty });
  }
  const gone = await gate.create(ctx, "buys", { item: "milk", bought_on: "2026-03-20", qty: 9 });
  await gate.markObsolete(ctx, "buys", gone.id);

  // Another home, with its own purchases of tea, which nothing here may reach.
  const [other] = await knex("workspaces").insert({ slug: `apps-every-other-${workspaceId}`, name: "Other", owner_user_id: userId, is_personal: false }).returning("id");
  const otherId = String(other.id ?? other);
  cleanup.after(async () => {
    for (const table of ["any_records", "any_resource_configs"]) await knex(table).where({ tenant_id: tenantOf(otherId) }).del();
    await knex("workspaces").where({ id: otherId }).del();
  });
  const otherOptions = home.memberOptions(userId, { id: otherId, slug: `apps-every-other-${workspaceId}` });
  await registry.createTable(owner, { key: "buys", fields: FIELDS }, otherOptions);
  for (const day of ["2026-03-01", "2026-03-02"]) await gate.create({ ...ctx, options: otherOptions }, "buys", { item: "tea", bought_on: day, qty: 1 });

  // The app: a screen reading buys, stock and secret_buys (so they're its tables, and other isn't), and its scripts.
  await apps.createApp(owner, { name: "Pantry" }, options);
  const saved = async (script) => assert.deepEqual((await scripts.save(owner, "pantry", script, options)).errors, []);
  await saved(querying("often", { from: "buys", ...EVERY }));
  await saved(querying("secret_often", { from: "secret_buys", ...EVERY }));
  await saved(querying("other_often", { from: "other", ...EVERY }));
  await saved({ ...querying("sneaky", { from: "buys", ...EVERY, values: { item: "x" } }), tests: [{ name: "refused", records: { buys: [] }, expectError: "isn't a setting of a query" }] });
  const definition = {
    home: "list",
    screens: {
      list: {
        data: {
          often: { from: "buys", ...EVERY },
          stock: { from: "stock", ...EVERY },
          secret: { from: "secret_buys", ...EVERY }
        },
        content: [{ type: "text", value: "Pantry" }]
      }
    }
  };
  assert.deepEqual((await apps.saveDraft(owner, "pantry", definition, "", options)).errors, []);
  await apps.publish(owner, "pantry", {}, options);
  const appId = (await apps.find("pantry", options)).id;
  const run = (key, runOptions = options) => scripts.runNamed("source", appId, key, {}, { kind: "screen" }, null, runOptions);

  await context.test("a screen's grouped query gives each group's last day, count, rate, usual days and due date, exactly", async () => {
    const answer = await runtime.query(ctx, { slug: appId, version: "live", screen: "list", query: "often" });
    assert.deepEqual(answer, { totals: EXPECTED });
  });

  await context.test("a script's records.query gives the same groups through the data gate", async () => {
    assert.deepEqual(await run("often"), { groups: EXPECTED, capped: false });
  });

  await context.test("a script's records.query reaches only its own home's records", async () => {
    assert.deepEqual((await run("often")).groups.map((group) => group.key), ["sugar", "milk", "eggs", "salt", "rice"], "the other home's tea isn't here");
  });

  await context.test("a script's records.query reads only the tables its app uses", async () => {
    await assert.rejects(run("other_often"), /records\.query reads only the tables this app uses, and Other isn't one of them/u);
  });

  await context.test("a private table's groups reach only whom its owners chose", async () => {
    await assert.rejects(run("secret_often", kimOptions), /Secret buys is private/iu);
    assert.deepEqual((await run("secret_often")).groups, EXPECTED, "its owner reads it");
  });

  await context.test("records.query takes no setting that writes, and sends no write", async () => {
    const writes = await statementsDuring(knex, () => assert.rejects(run("sneaky"), /records\.query: "values" isn't a setting of a query/u), /any_records/u);
    assert.deepEqual(writes.filter((statement) => /^\s*(insert|update|delete)\b/iu.test(statement.sql)), []);
  });

  await context.test("how often is one statement at 5 groups and at 500, and past 100 groups says it was cut", async () => {
    const add = (from, to) => gate.importRecords(ctx, "stock", Array.from({ length: to - from }, (_, index) => {
      const number = from + index;
      return { [ids["stock.item"]]: `item ${String(number).padStart(3, "0")}`, [ids["stock.bought_on"]]: `2026-01-${String((number % 28) + 1).padStart(2, "0")}`, [ids["stock.qty"]]: "1" };
    }));
    const ask = () => runtime.query(ctx, { slug: appId, version: "live", screen: "list", query: "stock" });
    await add(0, 5);
    await ask();
    let five = null;
    const fiveCount = await queriesDuring(knex, async () => (five = await ask()));
    const fiveRecords = await queriesDuring(knex, ask, { matching: /any_records/u });
    await add(5, 500);
    let many = null;
    const manyCount = await queriesDuring(knex, async () => (many = await ask()));
    assert.deepEqual([five.totals.length, five.capped], [5, undefined]);
    assert.deepEqual([many.totals.length, many.capped], [100, true]);
    assert.equal(manyCount, fiveCount, "the same queries however many groups");
    assert.equal(fiveRecords, 1, "the records are read in one statement");
    assert.equal(await queriesDuring(knex, ask, { matching: /any_records/u }), 1);
  });
});
