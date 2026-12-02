import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { __testables as anyapiTestables } from "../../packages/apps/src/server/anyapi.js";
import { createRuntime } from "../../packages/apps/src/server/runtime.js";
import { createScripts } from "../../packages/apps/src/server/scripts.js";
import { createTrial } from "../../packages/apps/src/server/trial.js";

// A script's rows take a tap, row buttons and a swipe (D-166): their steps hand the row's fields to a script, which works
// through the data gate as the person. And scripts read records by id (D-166: id == and id in, at most 100 ids), and a
// link's title when they ask for it (titles: true), one read per linked table however many records.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const { tenantOf } = anyapiTestables;
const action = (key, code, test) => ({ key, kind: "action", summary: `The ${key} button`, code, tests: [test] });
const source = (key, code, test) => ({ key, kind: "source", summary: `The ${key} data`, code, tests: [test] });
const ITEMS = { items: [{ name: "Milk" }, { name: "Eggs" }, { name: "Rice" }] };
const PURCHASES = { ...ITEMS, purchases: [{ item: "1", qty: 2, bought_on: "2026-03-01" }, { item: "1", qty: 2, bought_on: "2026-03-05" }, { item: "2", qty: 12, bought_on: "2026-03-02" }] };

const definition = {
  home: "list",
  screens: {
    list: {
      data: {
        low: { script: "low" },
        buys: { from: "buys" },
        secret: { from: "secret_buys" },
        bought: { from: "purchases" },
        hidden: { from: "vault_buys" }
      },
      content: [{
        type: "table",
        rows: "=data.low",
        // A table with row buttons compares figures (D-173): a script's row's are figures as their formulas say.
        columns: [{ label: "Item", value: "=row.item" }, { label: "How many", value: "=double(row.qty)" }, { label: "Twice", value: "=double(row.qty) * 2.0" }],
        onRowClick: [{ runScript: { script: "add", input: { item: "=row.item", qty: "=row.qty" } } }],
        rowActions: [
          { type: "button", label: "Keep it quiet", do: [{ runScript: { script: "add_secret", input: { item: "=row.item" } } }] },
          { type: "button", label: "Say it", do: [{ notify: "=row.item" }] }
        ],
        swipe: {
          label: "Add",
          do: [{ runScript: { script: "add", input: { item: "=row.item", qty: "=row.qty" } } }],
          undo: [{ runScript: { script: "take_back", input: { item: "=row.item" } } }]
        },
        empty: "Nothing here yet."
      }]
    },
    // The records picked in a screen value, by their ids (D-166).
    picked: {
      parent: "list",
      state: { chosen: { type: "string", default: "" } },
      data: { picked: { from: "items", where: '=id in state.chosen.split(",")', sort: "name" } },
      content: [{ type: "table", rows: "=data.picked", columns: [{ label: "Item", value: "=row.name" }], empty: "Nothing here yet." }]
    }
  }
};

test("a script's rows, and scripts reading records by id with their links' titles", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-script-rows" });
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
  const kimCtx = { ...ctx, options: home.memberOptions(kim, workspace, { role: "member", permissions: [] }), actor: { type: "person", id: kim, name: "Kim" } };

  for (const key of ["buys", "secret_buys"]) await registry.createTable(owner, { key, fields: [{ key: "item", type: "text" }, { key: "qty", type: "number" }] }, options);
  await registry.chooseAccess(owner, "secret_buys", { read: "managers", change: "managers" }, options);
  await registry.createTable(owner, { key: "items", fields: [{ key: "name", type: "text" }] }, options);
  await registry.createTable(owner, { key: "purchases", fields: [{ key: "item", type: "link", target: "items" }, { key: "qty", type: "number" }, { key: "bought_on", type: "date" }] }, options);
  // A table linking to a private one: its links' titles reach only whom the private table's owners chose.
  await registry.createTable(owner, { key: "vault", fields: [{ key: "name", type: "text" }] }, options);
  await registry.chooseAccess(owner, "vault", { read: "managers", change: "managers" }, options);
  await registry.createTable(owner, { key: "vault_buys", fields: [{ key: "item", type: "link", target: "vault" }, { key: "qty", type: "number" }, { key: "bought_on", type: "date" }] }, options);
  const ids = Object.fromEntries((await registry.loadTables(options)).flatMap((table) => table.fields.map((field) => [`${table.key}.${field.key}`, field.id])));
  const milk = await gate.create(ctx, "items", { name: "Milk" });
  const eggs = await gate.create(ctx, "items", { name: "Eggs" });
  const rice = await gate.create(ctx, "items", { name: "Rice" });
  for (const [item, qty, day] of [[milk, 2, "2026-03-01"], [milk, 2, "2026-03-05"], [eggs, 12, "2026-03-02"]]) await gate.create(ctx, "purchases", { item: item.id, qty, bought_on: day });

  const gold = await gate.create(ctx, "vault", { name: "Gold" });
  for (const day of ["2026-03-01", "2026-03-05"]) await gate.create(ctx, "vault_buys", { item: gold.id, qty: 1, bought_on: day });

  // Another home, with an item of its own, which nothing here may reach by its id.
  const [other] = await knex("workspaces").insert({ slug: `apps-script-rows-other-${workspaceId}`, name: "Other", owner_user_id: userId, is_personal: false }).returning("id");
  const otherId = String(other.id ?? other);
  cleanup.after(async () => {
    for (const table of ["any_records", "any_resource_configs"]) await knex(table).where({ tenant_id: tenantOf(otherId) }).del();
    await knex("workspaces").where({ id: otherId }).del();
  });
  const otherOptions = home.memberOptions(userId, { id: otherId, slug: `apps-script-rows-other-${workspaceId}` });
  await registry.createTable(owner, { key: "items", fields: [{ key: "name", type: "text" }] }, otherOptions);
  const theirs = await gate.create({ ...ctx, options: otherOptions }, "items", { name: "Their tea" });

  await apps.createApp(owner, { name: "Pantry" }, options);
  const saved = async (script) => assert.deepEqual((await scripts.save(owner, "pantry", script, options)).errors, []);
  await saved(source("low", 'async function main() { return [{ item: "Milk", qty: 2 }, { item: "Eggs", qty: 1 }] }',
    { name: "two", input: {}, expect: [{ item: "Milk", qty: 2 }, { item: "Eggs", qty: 1 }] }));
  await saved(action("add", 'async function main(input) { await records.create("buys", { item: input.item, qty: input.qty }); return { notify: "Added " + input.item } }',
    { name: "adds", input: { item: "Tea", qty: 1 }, records: { buys: [] }, expect: { notify: "Added Tea" } }));
  await saved(action("take_back", 'async function main(input) { const [row] = await records.list("buys", { where: "=item == params.item", params: { item: input.item }, limit: 1 }); if (row) await records.markObsolete("buys", row.id); return {} }',
    { name: "takes back", input: { item: "Tea" }, records: { buys: [{ item: "Tea", qty: 1 }] }, expect: {} }));
  await saved(action("add_secret", 'async function main(input) { await records.create("secret_buys", { item: input.item, qty: 1 }); return { notify: "Kept " + input.item } }',
    { name: "keeps", input: { item: "Tea" }, records: { secret_buys: [] }, expect: { notify: "Kept Tea" } }));
  await saved(source("named", 'async function main(input) { return (await records.list("items", { where: "=id in " + JSON.stringify(input.ids), sort: "name" })).map((row) => row.name) }',
    { name: "by id", input: { ids: ["1", "3"] }, records: ITEMS, expect: ["Milk", "Rice"] }));
  await saved(source("named_params", 'async function main(input) { return (await records.list("items", { where: "=id in params.ids", params: { ids: input.ids }, sort: "name" })).map((row) => row.name) }',
    { name: "by ids in params", input: { ids: ["1", "3"] }, records: ITEMS, expect: ["Milk", "Rice"] }));
  await saved(source("one", 'async function main(input) { return (await records.list("items", { where: "=id == params.id", params: { id: input.id } })).map((row) => row.name) }',
    { name: "by its id", input: { id: "2" }, records: ITEMS, expect: ["Eggs"] }));
  await saved(source("bought", 'async function main() { return (await records.list("purchases", { titles: true, sort: "bought_on", limit: 5 })).map((row) => [row.item, row.titles.item, row.qty]) }',
    { name: "with titles", input: {}, records: PURCHASES, expect: [["1", "Milk", 2], ["2", "Eggs", 12], ["1", "Milk", 2]] }));
  await saved(source("bought_plain", 'async function main() { return (await records.list("purchases", { sort: "bought_on", limit: 1 })).map((row) => [row.item, "titles" in row]) }',
    { name: "without titles", input: {}, records: PURCHASES, expect: [["1", false]] }));
  await saved(source("often", 'async function main() { return (await records.query({ from: "purchases", groupBy: "item", every: { date: "bought_on", amount: "qty" }, titles: true })).groups.map((group) => [group.title, group.count, group.dueOn]) }',
    { name: "with titles", input: {}, records: PURCHASES, expect: [["Milk", 2, "2026-03-09"], ["Eggs", 1, null]] }));
  await saved(source("vault_often", 'async function main() { return (await records.query({ from: "vault_buys", groupBy: "item", every: { date: "bought_on" }, titles: true })).groups.map((group) => [group.title, group.count]) }',
    { name: "with titles", input: {}, records: { vault: [{ name: "Gold" }], vault_buys: [{ item: "1", bought_on: "2026-03-01" }] }, expect: [["Gold", 1]] }));
  assert.deepEqual((await apps.saveDraft(owner, "pantry", definition, "", options)).errors, []);
  await apps.publish(owner, "pantry", {}, options);
  const appId = (await apps.find("pantry", options)).id;
  const press = (path, row, as = ctx) => runtime.action(as, { slug: "pantry", version: "live", screen: "list", path, row });
  const kept = async (table, as = ctx) => (await gate.read(as, table, {})).records.map((record) => [record[ids[`${table}.item`]], record[ids[`${table}.qty`]]]);
  const run = (key, input = {}) => scripts.runNamed("source", appId, key, input, { kind: "screen" }, null, options);
  const trial = createTrial({ apps, runtime, scripts });

  await context.test("tapping a script's row runs its script with that row's fields", async () => {
    const pressed = await press("content/0/onRowClick", { item: "Milk", qty: 2 });
    assert.deepEqual(pressed.effects, [{ notify: "Added Milk" }]);
    assert.deepEqual(await kept("buys"), [["Milk", 2]]);
  });

  await context.test("a swipe on a script's row runs its script, and Undo its undo script, with the row", async () => {
    assert.deepEqual((await press("content/0/swipe/do", { item: "Eggs", qty: 1 })).effects, [{ notify: "Added Eggs" }]);
    assert.deepEqual(await kept("buys"), [["Milk", 2], ["Eggs", 1]]);
    assert.deepEqual((await press("content/0/swipe/undo", { item: "Eggs", qty: 1 })).effects, []);
    assert.deepEqual(await kept("buys"), [["Milk", 2]]);
  });

  await context.test("a script's row is at most 50 plain fields, each text cut at 2,000 characters", async () => {
    assert.deepEqual((await press("content/0/rowActions/1/do", { item: "x".repeat(2500), qty: 1 })).effects, [{ notify: "x".repeat(2000) }]);
    const crowded = { ...Object.fromEntries(Array.from({ length: 50 }, (_, index) => [`extra_${index}`, index])), item: "Milk" };
    await assert.rejects(press("content/0/rowActions/1/do", crowded), /No such key: item/u);
  });

  await context.test("trying the draft presses a script's row, named by its place among the script's rows", async () => {
    await apps.saveDraft(owner, "pantry", definition, "v2", options);
    const tried = await trial.tryScreen(ctx, { slug: "pantry", screen: "list", press: "Say it", row: "2" });
    assert.deepEqual(tried.pressed, { button: "Say it", ok: true, saved: [], effects: [{ notify: "Eggs" }] });
    const missing = await trial.tryScreen(ctx, { slug: "pantry", screen: "list", press: "Say it", row: "3" });
    assert.deepEqual(missing.pressed, { button: "Say it", ok: false, error: "No row 3 in low's rows: give a row's id, or its place among them (1 for the first of 2)." });
  });

  await context.test("a screen's id in takes at most 100 ids, and says so", async () => {
    const pick = (ids) => runtime.query(ctx, { slug: "pantry", version: "live", screen: "picked", query: "picked", state: { chosen: ids.join(",") } });
    assert.deepEqual((await pick([rice.id, milk.id, theirs.id])).records.map((record) => record.name), ["Milk", "Rice"]);
    await assert.rejects(pick(Array.from({ length: 101 }, (_, index) => String(index + 1))), { statusCode: 400, message: "id in takes at most 100 ids." });
  });

  await context.test("a script's params hold a list of at most 100 texts, and say so past it", async () => {
    assert.deepEqual(await run("named_params", { ids: [rice.id, milk.id] }), ["Milk", "Rice"]);
    await assert.rejects(run("named_params", { ids: Array.from({ length: 101 }, (_, index) => String(index + 1)) }),
      /where: params\.ids is a list of at most 100 texts \(ids are texts, as records give them\)/u);
    await assert.rejects(run("named_params", { ids: [1, 3] }), /where: params\.ids is a list of at most 100 texts/u);
  });

  await context.test("a script's row is its fields, never a record's id", async () => {
    await assert.rejects(press("content/0/onRowClick", "12"), /Which row\?/u);
  });

  await context.test("someone without access to what the row's script changes is refused, and nothing changes", async () => {
    await assert.rejects(press("content/0/rowActions/0/do", { item: "Milk", qty: 2 }, kimCtx), /Secret buys is private/iu);
    assert.deepEqual(await kept("secret_buys"), []);
    assert.deepEqual((await press("content/0/rowActions/0/do", { item: "Milk", qty: 2 })).effects, [{ notify: "Kept Milk" }], "its owner may");
  });

  await context.test("a script reads records by their ids, exactly", async () => {
    assert.deepEqual(await run("named", { ids: [rice.id, milk.id] }), ["Milk", "Rice"]);
    assert.deepEqual(await run("one", { id: eggs.id }), ["Eggs"]);
  });

  await context.test("another home's ids, or ids that aren't ids, find nothing", async () => {
    assert.deepEqual(await run("named", { ids: [theirs.id, "tea", "-1"] }), []);
    assert.deepEqual(await run("one", { id: theirs.id }), []);
  });

  await context.test("at most 100 ids at once", async () => {
    await assert.rejects(run("named", { ids: Array.from({ length: 101 }, (_, index) => String(index + 1)) }), /id in takes at most 100 ids/u);
  });

  await context.test("links come back with their titles only when asked", async () => {
    assert.deepEqual(await run("bought"), [[milk.id, "Milk", 2], [eggs.id, "Eggs", 12], [milk.id, "Milk", 2]]);
    assert.deepEqual(await run("often"), [["Milk", 2, "2026-03-09"], ["Eggs", 1, null]]);
    assert.deepEqual(await run("bought_plain"), [[milk.id, false]], "a read that doesn't ask has no titles");
  });

  await context.test("a group's title from a private table is empty for someone who can't read it, as a list's link title is", async () => {
    assert.deepEqual(await run("vault_often"), [["Gold", 2]]);
    const asKim = home.memberOptions(kim, workspace, { role: "member", permissions: [] });
    assert.deepEqual(await scripts.runNamed("source", appId, "vault_often", {}, { kind: "screen" }, null, asKim), [[null, 2]]);
  });

  await context.test("reading by ids and with titles costs the same at 5 records and at 500", async () => {
    const add = (count, from) => gate.importRecords(ctx, "items", Array.from({ length: count }, (_, index) => ({ [ids["items.name"]]: `item ${from + index}` })));
    const buy = (count) => gate.importRecords(ctx, "purchases", Array.from({ length: count }, () => ({ [ids["purchases.item"]]: rice.id, [ids["purchases.qty"]]: "1", [ids["purchases.bought_on"]]: "2026-02-01" })));
    const ask = async () => {
      await run("named", { ids: [milk.id, eggs.id, rice.id] });
      await run("bought");
      await run("often");
    };
    await add(2, 0);
    await buy(2);
    await ask();
    const few = await queriesDuring(knex, ask);
    await add(495, 2);
    await buy(495);
    assert.equal(await queriesDuring(knex, ask), few);
  });
});
