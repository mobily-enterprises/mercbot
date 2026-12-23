import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { runTemplateScript } from "../support/templateScripts.mjs";

// Meal planner ticks things on the shopping list Shopping keeps too: its tick keeps the list row on its purchase, as
// Shopping's does, so unticking puts away the purchase that tick made, never the same thing bought the same day on a
// shop's way round in Shopping. A run's record calls are counted as the script makes them, on the script checks' own
// records.
const pool = createScriptPool({ warm: 1, size: 1 });
test.after(() => pool.close());

const TODAY = "2026-11-29";
const want = (fields = {}) => ({ name: "Milk", item: "1", amount: 1, section: "Dairy", done: true, removed: false, bought_on: TODAY, ...fields });
const putAway = (calls) => calls.filter((call) => call.operation === "markObsolete").map((call) => call.args[1]);

test("a tick in Meal planner keeps the list row it was on its purchase", async () => {
  const records = { shopping_items: [{ name: "Milk", section: "Dairy" }], shopping_wants: [want({ done: false, bought_on: null })] };
  const { calls } = await runTemplateScript(pool, "meal_planner", "bought", { today: TODAY, input: { id: "1" }, records });
  assert.deepEqual(calls.filter((call) => call.operation === "create").map((call) => call.args[1].want), ["1"]);
});

test("unticking in Meal planner puts away the purchase its tick made, not Shopping's of the same thing that day", async () => {
  const records = {
    shopping_shops: [{ name: "Coles", position: 1 }],
    shopping_items: [{ name: "Milk", section: "Dairy" }],
    shopping_wants: [want()],
    shopping_purchases: [{ item: "1", shop: "1", amount: 1, bought_on: TODAY }, { item: "1", amount: 1, bought_on: TODAY, want: "1" }]
  };
  const { value, calls } = await runTemplateScript(pool, "meal_planner", "put_back", { today: TODAY, input: { id: "1" }, records });
  assert.deepEqual([value, putAway(calls)], [{ notify: "Back on the list: Milk." }, ["2"]]);
});

test("unticking a thing ticked before purchases kept their row puts away that day's purchase with no row", async () => {
  const records = {
    shopping_items: [{ name: "Milk", section: "Dairy" }],
    shopping_wants: [want(), want()],
    shopping_purchases: [{ item: "1", amount: 1, bought_on: TODAY, want: "2" }, { item: "1", amount: 1, bought_on: TODAY }]
  };
  const { calls } = await runTemplateScript(pool, "meal_planner", "put_back", { today: TODAY, input: { id: "1" }, records });
  assert.deepEqual(putAway(calls), ["2"]);
});
