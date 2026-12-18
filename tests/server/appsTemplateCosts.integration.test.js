import assert from "node:assert/strict";
import test from "node:test";
import { installTemplate, useTemplate } from "../../packages/apps/src/server/templates.js";
import { appsHome, holdRegistryClock } from "../support/appsHome.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// What a template's install and the comparison with its update cost (templates.js), never more for a bigger template:
// making its tables reads the home's tables once, kept up to date with what it makes, not again after each change; and
// what an update would do to the records counts every table it names in one statement, however many.

/** A template `key` whose screen lists each of `tables` (text fields `title`), every one new to the home. */
function templateOf(key, tables) {
  const data = Object.fromEntries(tables.map((table) => [table, { from: table }]));
  return {
    key,
    name: `Template ${key}`,
    definition: { home: "main", screens: { main: { data, content: [{ type: "list", rows: `=data.${tables[0]}`, title: "=row.title", empty: "Nothing yet." }] } } },
    tables: tables.map((table) => ({ key: table, fields: [{ key: "title", type: "text" }, { key: "note", type: "text" }] }))
  };
}

test("installing a template reads the home's tables as often for 6 new tables as for 1", async (context) => {
  const home = await appsHome(context, { slug: "tpl-cost-tables" });
  const ctx = home.ctx({ type: "person", id: home.userId, name: "Pat" });
  const { registry, apps, gate, catalog, scripts, connectedAccess } = home.apps;
  let reads = 0;
  const counting = { ...registry, loadTables: (...args) => ((reads += 1), registry.loadTables(...args)) };
  const parts = { registry: counting, apps, gate, catalog, scripts, connectedAccess, connected: null, roleOf: async () => "owner", today: async () => "2026-06-01" };
  const readsInstalling = async (key, tables) => {
    useTemplate(templateOf(key, tables));
    reads = 0;
    const { errors } = await installTemplate(parts, ctx, key);
    assert.deepEqual(errors, []);
    return reads;
  };
  const one = await readsInstalling("one_table", ["single"]);
  const six = await readsInstalling("six_tables", ["first", "second", "third", "fourth", "fifth", "sixth"]);
  assert.deepEqual([one, six], [2, 2]);
});

test("comparing an app with its template's update counts the tables it leaves behind in the same statements for 1 as for 10", async (context) => {
  holdRegistryClock(context);
  const home = await appsHome(context, { slug: "tpl-cost-left" });
  const ctx = home.ctx({ type: "person", id: home.userId, name: "Pat" });
  const capability = home.apps;
  /** Template `key` installed with `kept` and `left`, a record in each of `left`; then its update, which has `kept` only. */
  const leaving = async (key, kept, left) => {
    useTemplate(templateOf(key, [kept, ...left]));
    const { app, errors } = await capability.installTemplate(ctx, key);
    assert.deepEqual(errors, []);
    for (const table of left) await capability.gate.create(ctx, table, { title: `A ${table}` });
    useTemplate(templateOf(key, [kept]));
    return app.slug;
  };
  const leavesOne = await leaving("leaves_one", "kept_one", ["left_one"]);
  const tenLeft = Array.from({ length: 10 }, (_, index) => `left_ten_${index + 1}`);
  const leavesTen = await leaving("leaves_ten", "kept_ten", tenLeft);
  const compared = async (slug) => {
    await capability.compareWithTemplate(home.options, slug);
    let answer = null;
    const queries = await queriesDuring(home.knex, async () => (answer = await capability.compareWithTemplate(home.options, slug)));
    return { unused: answer.data.unusedTables, queries };
  };
  const one = await compared(leavesOne);
  const ten = await compared(leavesTen);
  assert.deepEqual(one.unused, [{ table: "left_one", records: 1, movedBy: null }]);
  assert.deepEqual(ten.unused, tenLeft.map((table) => ({ table, records: 1, movedBy: null })));
  assert.equal(ten.queries, one.queries);
});

/**
 * A template `key` of two tables: `orders`, its `rollups` adding up `lines` (count and totals of their amounts), and
 * `lines`, linking to it.
 */
function templateWithRollups(key, rollups) {
  const measures = [{ measure: "count" }, { measure: "sum", field: "amount" }, { measure: "max", field: "amount" }, { measure: "count", where: "=amount > 10" }];
  return {
    key,
    name: `Template ${key}`,
    definition: { home: "main", screens: { main: { data: { all: { from: `${key}_orders` } }, content: [{ type: "list", rows: "=data.all", title: "=row.title", empty: "Nothing yet." }] } } },
    tables: [
      {
        key: `${key}_orders`,
        fields: [
          { key: "title", type: "text" },
          ...measures.slice(0, rollups).map((rollup, index) => ({ key: `total_${index + 1}`, type: "number", rollup: { from: `${key}_lines`, link: "order", ...rollup } }))
        ]
      },
      { key: `${key}_lines`, fields: [{ key: "title", type: "text" }, { key: "order", type: "link", target: `${key}_orders` }, { key: "amount", type: "number" }] }
    ]
  };
}

test("installing a template adds a table's 4 roll-ups in as many changes as 1", async (context) => {
  // Roll-ups are added once every table exists (D-140), a table's together, in one change (registry.js addFields),
  // as its other fields are: not one change each, each its own transactions, AnyAPI declaration and notice.
  holdRegistryClock(context);
  const home = await appsHome(context, { slug: "tpl-cost-rollups" });
  const ctx = home.ctx({ type: "person", id: home.userId, name: "Pat" });
  const transactions = async (key, rollups) => {
    useTemplate(templateWithRollups(key, rollups));
    let errors = null;
    const begun = await queriesDuring(home.knex, async () => ({ errors } = await home.apps.installTemplate(ctx, key)), { matching: /^\s*begin\b/iu });
    assert.deepEqual(errors, []);
    const orders = (await home.apps.registry.loadTables(home.options)).find((table) => table.key === `${key}_orders`);
    return { begun, rollups: orders.fields.filter((field) => field.options?.rollup).length };
  };
  const one = await transactions("rollups_one", 1);
  const four = await transactions("rollups_four", 4);
  assert.deepEqual([one.rollups, four.rollups], [1, 4]);
  assert.equal(four.begun, one.begun, `4 roll-ups: ${four.begun} transactions; 1 roll-up: ${one.begun}`);
});

test("installing a template saves its 6 scripts in the same statements as 1", async (context) => {
  // A template's scripts go to the app's draft together (scriptDrafts.js saveAll): their rows read, made and audited in a
  // statement each however many, not each its own.
  holdRegistryClock(context);
  const home = await appsHome(context, { slug: "tpl-cost-scripts" });
  const ctx = home.ctx({ type: "person", id: home.userId, name: "Pat" });
  const echo = (key) => ({
    key,
    kind: "function",
    summary: `Answers the name back (${key})`,
    settings: { params: ["name"] },
    code: "function main(name) { return name }",
    tests: [{ name: "a name", input: ["Ada"], expect: "Ada" }]
  });
  const statements = async (key, count) => {
    const template = templateOf(key, [`${key}_notes`]);
    useTemplate({ ...template, scripts: Array.from({ length: count }, (_, index) => echo(`echo_${index + 1}`)) });
    let installed = null;
    const queries = await queriesDuring(home.knex, async () => (installed = await home.apps.installTemplate(ctx, key)));
    assert.deepEqual(installed.errors, []);
    const { scripts } = await home.apps.scripts.list(installed.app.slug, { runs: 0 }, home.options);
    return { queries, scripts: scripts.map((script) => [script.key, script.version]) };
  };
  // The home's first app does what only a first does once: both are counted after one.
  await statements("scripts_first", 1);
  const one = await statements("scripts_one", 1);
  const six = await statements("scripts_six", 6);
  assert.deepEqual(one.scripts, [["echo_1", 1]]);
  assert.deepEqual(six.scripts, Array.from({ length: 6 }, (_, index) => [`echo_${index + 1}`, 1]));
  assert.equal(six.queries, one.queries, `6 scripts: ${six.queries} statements; 1 script: ${one.queries}`);
});
