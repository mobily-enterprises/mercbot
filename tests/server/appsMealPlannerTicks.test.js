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

// What a tick keeps as bought (`bought`'s amountBought): how many of the item, in its own unit, as how fast a thing runs
// out is counted in it; a weight its item isn't kept in, or one for an item kept in no unit, is one bought.
const SHOP = Object.freeze({
  shopping_units: [{ name: "box" }],
  shopping_items: [{ name: "Lasagne sheets", unit: "1", section: "Pantry" }, { name: "Courgettes", section: "Fruit and veg" }]
});
const boughtAmounts = async (wanted) => {
  const records = { ...SHOP, shopping_wants: [want({ done: false, bought_on: null, ...wanted })] };
  const { calls } = await runTemplateScript(pool, "meal_planner", "bought", { today: TODAY, input: { id: "1" }, records });
  return calls.filter((call) => call.operation === "create").map((call) => [call.args[0], call.args[1].amount]);
};

test("a tick of a weight its item isn't kept in counts as one bought", async () => {
  assert.deepEqual(await boughtAmounts({ name: "Lasagne sheets", item: "1", amount: 500, unit: "g" }), [["shopping_purchases", 1]]);
});

test("a tick of a weight for an item kept in no unit counts as one bought", async () => {
  assert.deepEqual(await boughtAmounts({ name: "Courgettes", item: "2", amount: 500, unit: "g" }), [["shopping_purchases", 1]]);
});

test("a tick of how many in its item's own unit counts that many bought", async () => {
  assert.deepEqual(await boughtAmounts({ name: "Lasagne sheets", item: "1", amount: 2, unit: "box" }), [["shopping_purchases", 2]]);
});

// A line typed for a meal (`add_to_list`): what it writes on the list, beside what it says.
const addToList = async (input, more = {}) => {
  const records = {
    ...SHOP,
    meals: [{ dish: "Vegetable lasagne", day: "2026-11-30" }],
    shopping_wants: [want({ name: "Courgettes", item: "2", amount: 2, section: "Fruit and veg", done: false, bought_on: null })],
    ...more
  };
  const { value, calls } = await runTemplateScript(pool, "meal_planner", "add_to_list", { today: TODAY, input, records });
  return { value, writes: calls.filter((call) => ["create", "update"].includes(call.operation)).map((call) => [call.operation, ...call.args]) };
};

test("a known item goes on the list for the meal, in its usual amount and unit, under its section, added today", async () => {
  assert.deepEqual(await addToList({ text: "lasagne sheets", meal: "1" }), {
    value: { notify: "Added Lasagne sheets." },
    writes: [["create", "shopping_wants", {
      name: "Lasagne sheets", item: "1", amount: null, unit: "box", section: "Pantry", added: TODAY, done: false, removed: false, meal: "1"
    }]]
  });
});

test("one already on the list takes the meal, and keeps its amount", async () => {
  assert.deepEqual(await addToList({ text: "courgettes", meal: "1" }), {
    value: { notify: "Courgettes is on the list already." },
    writes: [["update", "shopping_wants", "1", { meal: "1" }]]
  });
});

test("a new amount for one already on the list replaces its amount", async () => {
  assert.deepEqual(await addToList({ text: "3 courgettes" }), {
    value: { notify: "Courgettes is on the list: now 3." },
    writes: [["update", "shopping_wants", "1", { amount: 3 }]]
  });
});

test("a name in capitals finds its item, and makes none", async () => {
  assert.deepEqual(await addToList({ text: "COURGETTES" }), { value: { notify: "Courgettes is on the list already." }, writes: [] });
});

// A name with letters beyond A to Z that have a case ("éclair" for "Éclair") finds its item. The stand-in records fold
// all of Unicode, as a database with a Unicode locale does, so the script's own comparison among every item (for a
// database with the C locale, which folds only A to Z) isn't reached here.
test("a name cased beyond A to Z finds its item", async () => {
  const items = [...SHOP.shopping_items, { name: "Éclair", section: "Bakery" }];
  const { value, writes } = await addToList({ text: "éclair" }, { shopping_items: items });
  assert.deepEqual([value, writes.map(([operation, table]) => [operation, table])], [{ notify: "Added Éclair." }, [["create", "shopping_wants"]]]);
});
