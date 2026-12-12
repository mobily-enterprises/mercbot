import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { createScripts } from "../../packages/apps/src/server/scripts.js";

// A script's records.totals past 100 groups (D-164, amended 2026-12-12), on the test database: with all: true every
// group, a record call of the run's for each 100; with page, one page of 100 with `capped` and the `next` page.

const asked = (more) => `(input.sum ? { groupBy: "item", sum: "worth", ${more} } : { groupBy: "item", ${more} })`;
const SCRIPTS = [{
  key: "every",
  kind: "source",
  summary: "Every item's sales",
  code: `async function main(input) {
    for (let read = 0; read < (input.lists || 0); read += 1) await records.list("sales", { limit: 1 });
    const groups = await records.totals("sales", ${asked("all: true")});
    return [groups.length, groups[0], groups[groups.length - 1]];
  }`,
  tests: [{ name: "one", input: {}, records: { sales: [{ item: "a" }] }, expect: [1, { key: "a", count: 1 }, { key: "a", count: 1 }] }]
}, {
  key: "paged",
  kind: "source",
  summary: "A page of items' sales",
  code: `async function main(input) {
    const { totals, capped, next } = await records.totals("sales", ${asked("page: input.page")});
    return [totals.length, capped, next, totals[0] ?? null];
  }`,
  tests: [{ name: "one", input: { page: 1 }, records: { sales: [{ item: "a" }] }, expect: [1, false, null, { key: "a", count: 1 }] }]
}];

// Sale N: "item NNN", N + 1 of it, worth twice that (calculated).
const itemOf = (number) => `item ${String(number).padStart(3, "0")}`;

test("a script's totals past 100 groups", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-script-totals" });
  const { knex, userId, options } = home;
  let scripts = null;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, { context, rules: () => scripts });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }), homeBots: async () => [] });
  cleanup.after(() => scripts.close());
  const person = { type: "person", id: String(userId), name: "Pat" };
  const ctx = { options, actor: person, via: { kind: "data" } };

  await registry.createTable(person, { key: "sales", fields: [{ key: "item", type: "text" }, { key: "qty", type: "number" }, { key: "worth", type: "number", formula: "=qty * 2.0" }] }, options);
  const sales = (await registry.loadTables(options)).find((table) => table.key === "sales");
  const id = (key) => sales.fields.find((field) => field.key === key).id;
  await apps.createApp(person, { name: "Shop" }, options);
  for (const script of SCRIPTS) assert.deepEqual((await scripts.save(person, "shop", script, options)).errors, []);
  assert.deepEqual((await apps.saveDraft(person, "shop", { home: "list", screens: { list: { data: { sales: { from: "sales" } }, content: [{ type: "text", value: "Shop" }] } } }, "v1", options)).errors, []);
  await apps.publish(person, "shop", {}, options);
  const appId = (await apps.find("shop", options)).id;
  const run = (key, input) => scripts.runNamed("source", appId, key, input, { kind: "screen" }, null, options);
  const add = (from, to) => gate.importRecords(ctx, "sales", Array.from({ length: to - from }, (_, index) => ({ [id("item")]: itemOf(from + index), [id("qty")]: String(from + index + 1) })));
  /** A run's answer, its statements, and its grouped reads (aggregates) apart. */
  const counted = async (key, input) => {
    let answer = null;
    const aggregates = await queriesDuring(knex, async () => { answer = await run(key, input); }, { matching: /\bgroup by\b/iu });
    const queries = await queriesDuring(knex, () => run(key, input));
    return { answer, aggregates, queries };
  };

  await add(0, 100);
  await run("every", {});
  const hundred = await counted("every", {});
  const hundredPage = await run("paged", { page: 1 });
  await add(100, 250);
  const many = await counted("every", {});

  await context.test("at 100 groups, all: true gives the 100 and a page says nothing more follows", () => {
    assert.deepEqual(hundred.answer, [100, { key: "item 000", count: 1 }, { key: "item 099", count: 1 }]);
    assert.deepEqual(hundredPage, [100, false, null, { key: "item 000", count: 1 }]);
  });

  await context.test("past 100 groups, all: true gives every group, the largest first and ties by the group", () => {
    assert.deepEqual(many.answer, [250, { key: "item 000", count: 1 }, { key: "item 249", count: 1 }]);
  });

  await context.test("past 100 groups, all: true reads a grouped page for each 100, one more statement each", () => {
    assert.deepEqual([hundred.aggregates, many.aggregates, many.queries - hundred.queries], [1, 3, 2]);
  });

  await context.test("past 100 groups, all: true over a calculated field's sum gives every group", async () => {
    assert.deepEqual(await run("every", { sum: true }), [250, { key: "item 249", count: 1, total: 500 }, { key: "item 000", count: 1, total: 2 }]);
  });

  await context.test("past 100 groups, a page says capped and the next page while more follow", async () => {
    assert.deepEqual(await run("paged", { page: 1 }), [100, true, 2, { key: "item 000", count: 1 }]);
    assert.deepEqual(await run("paged", { page: 3 }), [50, false, null, { key: "item 200", count: 1 }]);
  });

  await context.test("past 100 groups, a page of a calculated field's sums says capped and the next page", async () => {
    assert.deepEqual(await run("paged", { page: 2, sum: true }), [100, true, 3, { key: "item 149", count: 1, total: 300 }]);
  });

  await context.test("all: true counts a record call for each 100 groups against the run's 50", async () => {
    assert.deepEqual((await run("every", { lists: 47 }))[0], 250);
    await assert.rejects(run("every", { lists: 48 }), { message: "Something went wrong in “Every item's sales”: at most 50 record calls per run", code: "apps_script_failed" });
  });

  await context.test("saving a script whose records.totals says neither all nor page is refused", async () => {
    const plain = { ...SCRIPTS[0], key: "plain", code: 'async function main() { return await records.totals("sales", { groupBy: "item" }) }', tests: [{ name: "none", input: {}, records: { sales: [] }, expect: [] }] };
    assert.deepEqual((await scripts.save(person, "shop", plain, options)).errors, [{ path: "code", message: "records.totals answers at most the 100 largest groups: say in each call whether it reads every group (all: true, a record call for each 100 groups) or one page of them (page: 1, 2, …, answered as { totals, capped, next })." }]);
  });
});
