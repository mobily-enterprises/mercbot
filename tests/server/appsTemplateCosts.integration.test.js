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
