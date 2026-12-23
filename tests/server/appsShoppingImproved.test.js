import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { runTemplateScript } from "../support/templateScripts.mjs";

// Shopping as a home's use improved it (D-308), and what was fixed in it on the way: its morning Use first and Monday
// running-low notes on the home's own clock, what needs eating found however full the kitchen is, the Monday note reading
// only what's still on the list, Binned lately by the day a thing was binned, and the List's swipe taking off the very
// thing swiped. A run's record calls are counted as the script makes them, on the script checks' own records.
const pool = createScriptPool({ warm: 1, size: 1 });
test.after(() => pool.close());

const shopping = () => __testables.TEMPLATES.find((template) => template.key === "shopping_list");
const scriptOf = (key) => shopping().scripts.find((script) => script.key === key);
const range = (count, make) => Array.from({ length: count }, (_, index) => make(index));
const TODAY = "2026-11-29";

test("Shopping's morning Use first and Monday running-low notes run at their hour in the home's own time zone", () => {
  const timetables = ["due_first_daily", "running_low_weekly"].map((key) => [key, scriptOf(key).settings]);
  assert.deepEqual(timetables, [
    ["due_first_daily", { at: "07:30", every: "day", timeZone: "home" }],
    ["running_low_weekly", { at: "07:30", day: 1, every: "week", timeZone: "home" }]
  ]);
});

/** A kitchen of `old` long-life things bought long ago, then milk opened four days ago that keeps five once open. */
function fullKitchen(old) {
  return {
    shopping_items: [{ name: "Long-life milk", section: "Pantry" }, { name: "Milk", section: "Dairy", open_days: 5, closed_days: 10 }],
    shopping_purchases: [
      ...range(old, () => ({ item: "1", amount: 1, used_up: false, bought_on: "2026-01-10" })),
      { item: "2", amount: 1, used_up: false, bought_on: "2026-11-24", opened_on: "2026-11-25" }
    ]
  };
}

test("Use first finds the milk to use today past 300 things long in the kitchen, on the List and in the morning note", async () => {
  for (const key of ["due_first", "due_first_daily"]) {
    const { value } = await runTemplateScript(pool, "shopping_list", key, { today: TODAY, input: {}, records: fullKitchen(320), notify: { member: { ok: true } } });
    const said = key === "due_first" ? value[0]?.text : value.text;
    assert.equal(said, "Use first: Milk 1 day left, and maybe more", key);
  }
});

test("the Monday running-low note reads only what's still on the list, however long the list's history", async () => {
  const records = {
    shopping_items: [{ name: "Milk", section: "Dairy" }, { name: "Bread", section: "Bakery" }],
    shopping_wants: [
      ...range(250, () => ({ name: "Milk", item: "1", amount: 1, added: "2026-06-01", done: true, removed: false, bought_on: "2026-06-01" })),
      { name: "Bread", item: "2", amount: 1, added: TODAY, done: false, removed: false }
    ],
    shopping_purchases: [{ item: "1", amount: 1, bought_on: "2026-11-15" }, { item: "1", amount: 1, bought_on: "2026-11-22" }]
  };
  const { value, calls } = await runTemplateScript(pool, "shopping_list", "running_low_weekly", { today: TODAY, input: {}, records, notify: { member: { ok: true } } });
  assert.deepEqual(value, { text: "Running low: Milk runs out today" });
  assert.equal(calls.filter((call) => call.operation === "list" && call.args[0] === "shopping_wants").length, 1, "one read of the list, never the ticked-off pages");
});

test("the Monday running-low note names what runs out past a hundred things long stopped", async () => {
  // 100 things bought weekly until August, long overdue (stopped), are due before the milk running out today: the 100
  // soonest due of one read are all stopped ones.
  const records = {
    shopping_items: [...range(100, (index) => ({ name: `Old ${String(index + 1).padStart(3, "0")}`, section: "Pantry" })), { name: "Milk", section: "Dairy" }],
    shopping_purchases: [
      ...range(100, (index) => [{ item: String(index + 1), amount: 1, bought_on: "2026-08-01" }, { item: String(index + 1), amount: 1, bought_on: "2026-08-08" }]).flat(),
      { item: "101", amount: 1, bought_on: "2026-11-15" },
      { item: "101", amount: 1, bought_on: "2026-11-22" }
    ]
  };
  const { value } = await runTemplateScript(pool, "shopping_list", "running_low_weekly", { today: TODAY, input: {}, records, notify: { member: { ok: true } } });
  assert.deepEqual(value, { text: "Running low: Milk runs out today" });
});

test("Binned keeps the day it was binned, and Binned lately lists the latest binned first, with that day", async () => {
  const records = { shopping_items: [{ name: "Cauliflower", section: "Fruit and veg" }], shopping_purchases: [{ item: "1", amount: 1, used_up: false, bought_on: "2026-11-01" }] };
  const { value, calls } = await runTemplateScript(pool, "shopping_list", "binned", { today: TODAY, input: { id: "1" }, records });
  assert.deepEqual(value, { notify: "Binned Cauliflower." });
  assert.deepEqual(calls.filter((call) => call.operation === "update").map((call) => call.args[2]), [{ used_up: true, ended: "Binned", used_on: TODAY }]);
  const binned = shopping().definition.screens.kitchen.data.binned;
  assert.deepEqual([binned.sort, binned.where], ["-used_on", '=ended == "Binned"']);
});

test("the List's Remove takes off the very thing swiped, of two of one name, and its Undo puts that one back", async () => {
  const wants = shopping().definition.screens.list.content.find((part) => part.rows === "=data.wants");
  assert.deepEqual([wants.swipe.do[0].runScript, wants.swipe.undo[0].runScript], [{ script: "take_off", input: { id: "=row.id" } }, { script: "keep_on_list", input: { id: "=row.id" } }]);
  const records = {
    shopping_items: [{ name: "Milk", section: "Dairy" }],
    shopping_wants: [
      { name: "Milk", item: "1", amount: 1, added: TODAY, done: false, removed: false },
      { name: "Milk", item: "1", amount: 2, added: TODAY, done: false, removed: false }
    ]
  };
  const { value, calls } = await runTemplateScript(pool, "shopping_list", "take_off", { today: TODAY, input: { id: "1" }, records });
  assert.deepEqual(value, { notify: "Taken off the list: Milk." });
  assert.deepEqual(calls.filter((call) => call.operation === "update").map((call) => [call.args[1], call.args[2]]), [["1", { removed: true }]]);
});

test("the List names every shop of each thing on it, past a hundred links to shops among its things", async () => {
  // 51 things on the list, each sold at Coles (first) and Aldi: 102 links, more than one read of a hundred holds.
  const records = {
    shopping_shops: [{ name: "Coles", position: 1 }, { name: "Aldi", position: 2 }],
    shopping_items: range(51, (index) => ({ name: `Thing ${String(index + 1).padStart(2, "0")}` })),
    shopping_item_shops: range(51, (index) => [{ item: String(index + 1), shop: "1", preference: 1 }, { item: String(index + 1), shop: "2", preference: 2 }]).flat(),
    shopping_wants: range(51, (index) => ({ name: `Thing ${String(index + 1).padStart(2, "0")}`, item: String(index + 1), amount: 1, added: TODAY, done: false, removed: false }))
  };
  const { value } = await runTemplateScript(pool, "shopping_list", "list_rows", { today: TODAY, input: {}, records });
  assert.deepEqual([value.length, value.filter((row) => row.shops !== "①Coles · ②Aldi").map((row) => [row.name, row.shops])], [51, []]);
});

test("To set up lists every item with no shop, past five hundred items", async () => {
  const records = { shopping_items: range(501, (index) => ({ name: `Thing ${String(index + 1).padStart(3, "0")}`, section: "Pantry", open_days: 5 })) };
  const { value } = await runTemplateScript(pool, "shopping_list", "unset", { today: TODAY, input: {}, records });
  assert.deepEqual([value.no_shop.length, value.no_shop.at(-1).name], [501, "Thing 501"]);
});

test("a shop's way round still walks the shop when a thing on the list has no item", async () => {
  const records = {
    shopping_shops: [{ name: "Coles", position: 1 }],
    shopping_items: [{ name: "Milk", section: "Dairy" }],
    shopping_item_shops: [{ item: "1", shop: "1", preference: 1, area: "Fridges", distance: 70 }],
    shopping_wants: [
      { name: "Milk", item: "1", amount: 2, added: TODAY, done: false, removed: false },
      { name: "Bread", item: null, amount: 1, added: TODAY, done: false, removed: false }
    ]
  };
  const { value } = await runTemplateScript(pool, "shopping_list", "shop_route", { today: TODAY, input: { shop: "1" }, records });
  assert.deepEqual(value.map((row) => [row.step, row.area, row.item]), [[1, "Fridges", "Milk"]]);
});

/** A home of 101 shops, the last its Milk's only one. */
const manyShops = () => ({
  shopping_shops: range(101, (index) => ({ name: `Shop ${String(index + 1).padStart(3, "0")}`, position: index + 1 })),
  shopping_items: [{ name: "Milk", section: "Dairy" }],
  shopping_item_shops: [{ item: "1", shop: "101", preference: 1 }],
  shopping_wants: [{ name: "Milk", item: "1", amount: 1, added: TODAY, done: false, removed: false }]
});

test("a tick names the shop it goes in at past a hundred shops, and records the shop named", async () => {
  const { value } = await runTemplateScript(pool, "shopping_list", "where_went", { today: TODAY, input: { want: "1" }, records: manyShops() });
  assert.deepEqual([value.shop, value.name], ["101", "Shop 101"]);
  const { calls } = await runTemplateScript(pool, "shopping_list", "bought", { today: TODAY, input: { id: "1", shop: "Shop 101" }, records: manyShops() });
  assert.deepEqual(calls.filter((call) => call.operation === "create").map((call) => call.args[1].shop), ["101"]);
});

/** Milk ticked on the List today, and Milk got again on Aldi's way round today: two purchases of one item that day. */
const milkTwiceToday = (listPurchase) => ({
  shopping_shops: [{ name: "Coles", position: 1 }, { name: "Aldi", position: 2 }],
  shopping_items: [{ name: "Milk", section: "Dairy" }],
  shopping_wants: [{ name: "Milk", item: "1", amount: 1, added: TODAY, done: true, removed: false, bought_on: TODAY }],
  shopping_purchases: [{ item: "1", shop: "2", amount: 1, bought_on: TODAY }, { item: "1", shop: "1", amount: 1, bought_on: TODAY, ...listPurchase }]
});
const putAway = (calls) => calls.filter((call) => call.operation === "markObsolete").map((call) => call.args[1]);

test("a tick on the List keeps the List row it was on its purchase", async () => {
  const records = { shopping_items: [{ name: "Milk", section: "Dairy" }], shopping_wants: [{ name: "Milk", item: "1", amount: 1, added: TODAY, done: false, removed: false }] };
  const { calls } = await runTemplateScript(pool, "shopping_list", "bought", { today: TODAY, input: { id: "1" }, records });
  assert.deepEqual(calls.filter((call) => call.operation === "create").map((call) => call.args[1].want), ["1"]);
});

test("unticking a List row puts away the purchase it made, not the same thing ticked on a shop's way round", async () => {
  const { value, calls } = await runTemplateScript(pool, "shopping_list", "put_back", { today: TODAY, input: { id: "1" }, records: milkTwiceToday({ want: "1" }) });
  assert.deepEqual([value, putAway(calls)], [{ notify: "Back on the list: Milk." }, ["2"]]);
});

test("unticking a List row ticked before purchases kept their row puts away that day's purchase with no row", async () => {
  const before = milkTwiceToday({});
  const records = {
    ...before,
    shopping_wants: [...before.shopping_wants, { name: "Milk", item: "1", amount: 1, added: TODAY, done: true, removed: false, bought_on: TODAY }],
    shopping_purchases: [{ item: "1", shop: "2", amount: 1, bought_on: TODAY, want: "2" }, { item: "1", amount: 1, bought_on: TODAY }]
  };
  const { calls } = await runTemplateScript(pool, "shopping_list", "put_back", { today: TODAY, input: { id: "1" }, records });
  assert.deepEqual(putAway(calls), ["2"]);
});

/** Bread bought a week apart, so it runs out today. */
const breadRunningOut = { name: "Bread", section: "Bakery" };
const breadPurchases = (item) => [{ item, amount: 1, bought_on: "2026-11-15" }, { item, amount: 1, bought_on: "2026-11-22" }];

test("the Monday running-low note never names what's on the list past five thousand things on it", async () => {
  // The list's 51st page holds Bread: pages of 100 Milk wants come first.
  const records = { shopping_items: [{ name: "Milk", section: "Dairy" }, breadRunningOut], shopping_purchases: breadPurchases("2") };
  const pages = (group, operation, args) => {
    if (group !== "records" || operation !== "list" || args[0] !== "shopping_wants") return undefined;
    const page = args[1].page;
    if (page <= 50) return range(100, (index) => ({ id: String((page - 1) * 100 + index + 1), name: "Milk", item: "1", done: false, removed: false }));
    return page === 51 ? [{ id: "5001", name: "Bread", item: "2", done: false, removed: false }] : [];
  };
  const { value } = await runTemplateScript(pool, "shopping_list", "running_low_weekly", { today: TODAY, input: {}, records, notify: { member: { ok: true } } }, pages);
  assert.deepEqual(value, {});
});

test("the Monday running-low note says there may be more when more runs out soon than one read works out", async () => {
  const name = (index) => `Thing ${String(index + 1).padStart(3, "0")}`;
  const records = {
    shopping_items: range(101, (index) => ({ name: name(index), section: "Pantry" })),
    shopping_purchases: range(101, (index) => breadPurchases(String(index + 1))).flat()
  };
  const { value } = await runTemplateScript(pool, "shopping_list", "running_low_weekly", { today: TODAY, input: {}, records, notify: { member: { ok: true } } });
  assert.deepEqual(value, { text: `Running low: ${range(4, (index) => `${name(index)} runs out today`).join(" · ")} and 96 more, and maybe more: see the List` });
});

// The List's Running low leaves what's on the list out of its read (dueSoon); the Monday note reckons the same, so a
// hundred listed things running out today never take the hundred its read works out from Bread, out tomorrow.
test("the Monday running-low note names what runs out behind a hundred things on the list due sooner", async () => {
  const tomorrow = [{ item: "101", amount: 1, bought_on: "2026-11-16" }, { item: "101", amount: 1, bought_on: "2026-11-23" }];
  const records = {
    shopping_items: [...range(100, (index) => ({ name: `Listed ${String(index + 1).padStart(3, "0")}`, section: "Pantry" })), breadRunningOut],
    shopping_purchases: [...range(100, (index) => breadPurchases(String(index + 1))).flat(), ...tomorrow],
    shopping_wants: range(100, (index) => ({ name: `Listed ${index + 1}`, item: String(index + 1), amount: 1, added: TODAY, done: false, removed: false }))
  };
  const { value } = await runTemplateScript(pool, "shopping_list", "running_low_weekly", { today: TODAY, input: {}, records, notify: { member: { ok: true } } });
  assert.deepEqual(value, { text: "Running low: Bread runs out tomorrow" });
});

test("the Monday running-low note never names a thing whose item is gone", async () => {
  const records = { shopping_items: [breadRunningOut], shopping_purchases: [...breadPurchases("1"), ...breadPurchases("9")] };
  const { value } = await runTemplateScript(pool, "shopping_list", "running_low_weekly", { today: TODAY, input: {}, records, notify: { member: { ok: true } } });
  assert.deepEqual(value, { text: "Running low: Bread runs out today" });
});

test("Use first says there may be more when the kitchen holds more than its reads take in", async () => {
  // 250 long-life things bought a day apart from New Year, each kept ten days: the oldest 100 and the latest 100 are read.
  const day = (index) => new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10);
  const records = {
    shopping_items: [{ name: "Long-life milk", section: "Pantry", closed_days: 10 }],
    shopping_purchases: range(250, (index) => ({ item: "1", amount: 1, used_up: false, bought_on: day(index) }))
  };
  for (const key of ["due_first", "due_first_daily"]) {
    const { value } = await runTemplateScript(pool, "shopping_list", key, { today: TODAY, input: {}, records, notify: { member: { ok: true } } });
    const said = key === "due_first" ? value[0]?.text : value.text;
    assert.equal(said, "Use first: Long-life milk 322 days past · Long-life milk 321 days past · Long-life milk 320 days past · Long-life milk 319 days past and 196 more, and maybe more", key);
  }
});
