import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts, holdRegistryClock } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { createRuntime } from "../../packages/apps/src/server/runtime.js";

// A screen's totals answer at most 100 groups (D-164, amended 2026-12-12): the largest, or a period's newest, and past
// them `capped` says there were more, never silently. A script's records.totals, through the data gate's totals, stays
// a list of those 100.

const definition = {
  home: "list",
  screens: {
    list: {
      data: {
        byItem: { from: "sales", groupBy: "item" },
        worthByItem: { from: "sales", groupBy: "item", sum: "worth" },
        byDay: { from: "sales", groupBy: "sold_on", by: "day" },
        worthByDay: { from: "sales", groupBy: "sold_on", by: "day", sum: "worth" }
      },
      content: [{ type: "totals", label: "By item", rows: "=data.byItem" }, { type: "chart", label: "Worth", rows: "=data.worthByItem", measure: "total" }]
    }
  }
};

// Sale N: "item NNN", sold on 1 January 2026 plus N days, N + 1 of them, worth twice that (calculated).
const DAY = Date.UTC(2026, 0, 1);
const dayOf = (number) => new Date(DAY + number * 86400000).toISOString().slice(0, 10);
const itemOf = (number) => `item ${String(number).padStart(3, "0")}`;

test("a screen's totals past 100 groups", async (context) => {
  // The registry's cache clock held, so a refresh of the home's tables never lands in one count and not another.
  holdRegistryClock(context);
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-totals-capped" });
  const { knex, userId, options } = home;
  const { registry, gate, apps, practices } = appsParts(home);
  const runtime = createRuntime({ apps, gate, practices, scripts: { functionsFor: async () => null } });
  const person = { type: "person", id: String(userId), name: "Pat" };
  const ctx = { options, actor: person, via: { kind: "data" } };

  await registry.createTable(person, {
    key: "sales",
    fields: [{ key: "item", type: "text" }, { key: "sold_on", type: "date" }, { key: "qty", type: "number" }, { key: "worth", type: "number", formula: "=qty * 2.0" }]
  }, options);
  const sales = (await registry.loadTables(options)).find((table) => table.key === "sales");
  const id = (key) => sales.fields.find((field) => field.key === key).id;
  await apps.createApp(person, { name: "Shop" }, options);
  assert.deepEqual((await apps.saveDraft(person, "shop", definition, "v1", options)).errors, []);
  await apps.publish(person, "shop", {}, options);
  const add = (from, to) => gate.importRecords(ctx, "sales", Array.from({ length: to - from }, (_, index) => {
    const number = from + index;
    return { [id("item")]: itemOf(number), [id("sold_on")]: dayOf(number), [id("qty")]: String(number + 1) };
  }));
  const ask = (query) => runtime.query(ctx, { slug: "shop", screen: "list", query });
  const shape = ({ totals, capped }) => [totals.length, capped];

  await add(0, 5);
  await ask("byItem");
  const fewCount = await queriesDuring(knex, () => ask("byItem"));
  const few = await Promise.all(["byItem", "worthByItem", "byDay", "worthByDay"].map(ask));
  await add(5, 100);
  const hundred = await Promise.all(["byItem", "worthByItem", "byDay", "worthByDay"].map(ask));
  await add(100, 150);
  let many = null;
  const manyCount = await queriesDuring(knex, async () => (many = await ask("byItem")));

  await context.test("up to 100 groups, a screen's totals are all there and say nothing of more", () => {
    assert.deepEqual(few.map(shape), [[5, undefined], [5, undefined], [5, undefined], [5, undefined]]);
    assert.deepEqual(hundred.map(shape), [[100, undefined], [100, undefined], [100, undefined], [100, undefined]]);
  });

  await context.test("past 100 groups, a screen's counted totals keep 100 and say capped", () => {
    assert.deepEqual(shape(many), [100, true]);
  });

  await context.test("a screen's counted totals are the same queries at 5 groups and at 150", () => {
    assert.equal(manyCount, fewCount);
  });

  await context.test("past 100 groups, a calculated field's sums keep the 100 largest and say capped", async () => {
    const { totals, capped } = await ask("worthByItem");
    assert.deepEqual([totals.length, capped, totals[0], totals.at(-1)], [100, true, { key: "item 149", count: 1, total: 300 }, { key: "item 050", count: 1, total: 102 }]);
  });

  await context.test("past 100 days, totals by day keep the newest 100, oldest first, and say capped", async () => {
    const { totals, capped } = await ask("byDay");
    assert.deepEqual([totals.length, capped, totals[0].key, totals.at(-1).key], [100, true, "2026-02-20", "2026-05-30"]);
  });

  await context.test("past 100 days, a calculated field's sums by day keep the newest 100 and say capped", async () => {
    const { totals, capped } = await ask("worthByDay");
    assert.deepEqual([totals.length, capped, totals[0], totals.at(-1).key], [100, true, { key: "2026-02-20", count: 1, total: 102, label: "20 Feb 2026" }, "2026-05-30"]);
  });

  await context.test("the data gate's totals, which a script's records.totals answers, stay a list of the 100 largest", async () => {
    const totals = await gate.totals(ctx, "sales", { groupBy: id("item"), measure: "sum", field: id("qty") });
    assert.deepEqual([Array.isArray(totals), totals.length, totals[0], totals.at(-1)], [true, 100, { key: "item 149", count: 1, total: 150 }, { key: "item 050", count: 1, total: 51 }]);
  });
});
