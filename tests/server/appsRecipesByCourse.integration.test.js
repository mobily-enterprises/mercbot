import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";

// Family recipes' By course: how many recipes there are of each course, read on 8 June 2026 at noon.

test("By course counts the recipes of each course", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-06-08T12:00:00.000Z") });
  const { gate, ctx, query } = await freshTemplateApp(context, "recipes", "recipes-courses");
  for (const [name, course] of [["Lasagne", "Main"], ["Curry", "Main"], ["Trifle", "Dessert"], ["Lemonade", undefined]]) {
    await gate.create(ctx, "recipes", { name, course });
  }
  const { totals } = await query("summary", "byCourse");
  assert.deepEqual(totals.map((group) => [group.key, group.count]).sort(), [[null, 1], ["Dessert", 1], ["Main", 2]]);
});
