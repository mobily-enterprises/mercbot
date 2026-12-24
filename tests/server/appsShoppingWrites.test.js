import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { runTemplateScript } from "../support/templateScripts.mjs";

// What Shopping's scripts write and send, beside what they say back. A script's own tests (D-35) check only what it
// returns, so each record it writes, and each notice a job sends, is checked here, as the script makes the call, on the
// script checks' own records. And the to-buy reckoning each of to_buy, shop_run, shop_route and add_running_low carries
// a copy of: things long stopped left out of each, and past a hundred running low, the List says there's more.
const pool = createScriptPool({ warm: 1, size: 1 });
test.after(() => pool.close());

const TODAY = "2026-11-29";
const range = (count, make) => Array.from({ length: count }, (_, index) => make(index));
const run = (script, input, records, more = {}, answer) => runTemplateScript(pool, "shopping_list", script, { today: TODAY, input, records, ...more }, answer);
/** The record calls of one kind a run made, each as [table, ...the rest of its arguments]. */
const made = (calls, operation) => calls.filter((call) => call.operation === operation).map((call) => call.args);

const shops = [{ name: "Coles", position: 1 }, { name: "Aldi", position: 2 }];
const want = (values) => ({ name: "Milk", item: "1", amount: 1, added: TODAY, done: false, removed: false, ...values });

test("a tick in its item's own unit buys as many as the list said", async () => {
  const records = { shopping_units: [{ name: "carton" }], shopping_items: [{ name: "Milk", unit: "1" }], shopping_wants: [want({ amount: 2, unit: "carton" })] };
  const { value, calls } = await run("bought", { id: "1" }, records);
  assert.deepEqual([value, made(calls, "create")], [{ notify: "Got Milk." }, [["shopping_purchases", { item: "1", shop: null, amount: 2, bought_on: TODAY, want: "1" }]]]);
});

test("a tick of a weight its item isn't kept in buys one", async () => {
  const records = { shopping_units: [{ name: "carton" }], shopping_items: [{ name: "Milk", unit: "1" }], shopping_wants: [want({ amount: 500, unit: "ml" })] };
  const { calls } = await run("bought", { id: "1" }, records);
  assert.deepEqual(made(calls, "create").map(([, values]) => values.amount), [1]);
});

/** Milk sold at both shops, Aldi its first choice, though Coles comes first in the home's order; and Bread, sold nowhere. */
const milkAtAldi = () => ({
  shopping_shops: shops,
  shopping_items: [{ name: "Milk" }, { name: "Bread" }],
  shopping_item_shops: [{ item: "1", shop: "1", preference: 2 }, { item: "1", shop: "2", preference: 1 }],
  shopping_wants: [want({}), want({ name: "Bread", item: "2" })]
});
const shopsBought = (calls) => made(calls, "create").map(([, values]) => values.shop);

test("a tick with no shop given is kept at its item's first-choice shop", async () => {
  const { calls } = await run("bought", { id: "1" }, milkAtAldi());
  assert.deepEqual(shopsBought(calls), ["2"]);
});

test("a tick at a shop named rather than numbered is kept at that shop", async () => {
  const { calls } = await run("bought", { id: null, item: "2", shop: "aldi", amount: 1 }, milkAtAldi());
  assert.deepEqual(shopsBought(calls), ["2"]);
});

test("a tick of a thing sold at no shop is kept with no shop", async () => {
  const { calls } = await run("bought", { id: "2" }, milkAtAldi());
  assert.deepEqual(shopsBought(calls), [null]);
});

test("a new amount typed for a thing on the list is its amount there", async () => {
  const records = { shopping_units: [{ name: "carton" }], shopping_items: [{ name: "Milk", unit: "1" }], shopping_wants: [want({ unit: "carton" })] };
  const { value, calls } = await run("add", { text: "3 milk" }, records);
  assert.deepEqual([value, made(calls, "update"), made(calls, "create")], [{ notify: "Milk is on the list: now 3 cartons." }, [["shopping_wants", "1", { amount: 3 }]], []]);
});

test("a weight typed for a thing on the list is its amount, in that weight's unit", async () => {
  const records = { shopping_units: [{ name: "carton" }], shopping_items: [{ name: "Milk", unit: "1" }], shopping_wants: [want({ unit: "carton" })] };
  const { calls } = await run("add", { text: "2 l milk" }, records);
  assert.deepEqual(made(calls, "update"), [["shopping_wants", "1", { amount: 2, unit: "L" }]]);
});

/** Things bought a week apart, so each runs out today: `count` of them, `name`d. */
const runningOut = (count, name) => ({
  shopping_shops: [shops[0]],
  shopping_items: range(count, (index) => ({ name: name(index), section: "Pantry" })),
  shopping_item_shops: range(count, (index) => ({ item: String(index + 1), shop: "1", preference: 1 })),
  shopping_purchases: range(count, (index) => [{ item: String(index + 1), amount: 2, bought_on: "2026-11-15" }, { item: String(index + 1), amount: 2, bought_on: "2026-11-22" }]).flat()
});
const thing = (index) => `Thing ${String(index + 1).padStart(3, "0")}`;

test("Add running low puts each thing running low on the list, as many as were last bought", async () => {
  const { value, calls } = await run("add_running_low", {}, runningOut(2, thing));
  assert.deepEqual([value, made(calls, "createMany")], [{ notify: "Added 2 running low to the list." }, [["shopping_wants", range(2, (index) => ({
    name: thing(index), item: String(index + 1), amount: 2, unit: null, section: "Pantry", added: TODAY, done: false, removed: false
  }))]]]);
});

test("Add running low puts forty on the list a press, and says to press again for the rest", async () => {
  const { value, calls } = await run("add_running_low", {}, runningOut(41, thing));
  assert.deepEqual([value, made(calls, "createMany").map(([, list]) => [list.length, new Set(list.map((entry) => entry.item)).size])], [{ notify: "Added 40 running low to the list. Press it again for the rest." }, [[40, 40]]]);
});

/** Bread running out today, and Soap bought weekly until October: long overdue, so stopped. */
const breadAndStoppedSoap = () => ({
  shopping_shops: [shops[0]],
  shopping_items: [{ name: "Bread", section: "Bakery" }, { name: "Soap", section: "Household" }],
  shopping_item_shops: [{ item: "1", shop: "1", preference: 1 }, { item: "2", shop: "1", preference: 1 }],
  shopping_purchases: [
    { item: "1", amount: 1, bought_on: "2026-11-15" }, { item: "1", amount: 1, bought_on: "2026-11-22" },
    { item: "2", amount: 1, bought_on: "2026-10-01" }, { item: "2", amount: 1, bought_on: "2026-10-08" }
  ]
});

test("a shop run leaves out what was long stopped", async () => {
  const { value } = await run("shop_run", { shops: ["Coles"] }, breadAndStoppedSoap());
  assert.deepEqual(value.map((row) => [row.item, row.why]), [["Bread", "Running low"]]);
});

test("a shop's way round leaves out what was long stopped", async () => {
  const { value } = await run("shop_route", { shop: "Coles" }, breadAndStoppedSoap());
  assert.deepEqual(value.map((row) => [row.item, row.why]), [["Bread", "Running low"]]);
});

test("Add running low leaves out what was long stopped", async () => {
  const { calls } = await run("add_running_low", {}, breadAndStoppedSoap());
  assert.deepEqual(made(calls, "createMany").map(([, list]) => list.map((entry) => entry.name)), [["Bread"]]);
});

test("the List's Running low names what runs out past a hundred things long stopped", async () => {
  // 100 things bought weekly until August, long overdue, are the soonest due of one read; Milk runs out today behind them.
  const records = {
    shopping_items: [...range(100, (index) => ({ name: `Old ${thing(index)}` })), { name: "Milk" }],
    shopping_purchases: [
      ...range(100, (index) => [{ item: String(index + 1), amount: 1, bought_on: "2026-08-01" }, { item: String(index + 1), amount: 1, bought_on: "2026-08-08" }]).flat(),
      { item: "101", amount: 1, bought_on: "2026-11-15" }, { item: "101", amount: 1, bought_on: "2026-11-22" }
    ]
  };
  const { value } = await run("to_buy", { only: "screen" }, records);
  assert.deepEqual([value.low.map((row) => [row.item, row.when]), value.more], [[["Milk", "Runs out today"]], []]);
});

const MORE = "More is running low than this: only the 100 soonest due are worked out. Buy some of these and the rest show.";

test("past a hundred running low, the List's Running low says there's more", async () => {
  const { value } = await run("to_buy", { only: "screen" }, runningOut(101, thing));
  assert.deepEqual([value.low.length, value.more], [100, [{ text: MORE }]]);
});

test("past a hundred running low, the list to buy ends with a More running low row", async () => {
  const { value } = await run("to_buy", {}, runningOut(101, thing));
  assert.deepEqual([value.length, value.at(-1)], [101, { item: null, amount: null, unit: "", why: "More running low", when: MORE }]);
});

/** The old Shopping list's things still to get, by their titles, and the home's items. */
const oldList = (titles, items, wants = []) => ({
  list_items: titles.map((title) => ({ kind: "shopping", title, done: false })),
  shopping_items: items.map((name) => ({ name, section: "Pantry" })),
  shopping_wants: wants
});

test("bringing in the old list puts each thing on the list, the item of its name found in any case or made, and ticks the old one off", async () => {
  const { value, calls } = await run("import_old_list", {}, oldList(["milk", "Bread"], ["Milk"]));
  const wantOf = (name, item, section) => ["shopping_wants", { name, item, amount: null, unit: null, section, added: TODAY, done: false, removed: false }];
  assert.deepEqual([value, made(calls, "create")], [
    { notify: "Brought in 2 from your old list." },
    [["shopping_items", { name: "Bread", section: null }], wantOf("Bread", "1001", null), wantOf("Milk", "1", "Pantry")]
  ]);
  assert.deepEqual(made(calls, "update"), [["list_items", "2", { done: true }], ["list_items", "1", { done: true }]], "by title: Bread, then milk");
});

// The script checks' records fold every letter's case in lowerAscii(), as a database with a full locale does. A database
// with the C locale folds only A to Z, so there a name read by lowerAscii() finds no "Éclair" for "éclair": answered so.
const cLocale = (group, operation, args) => (group === "records" && operation === "list" && String(args[1]?.where).includes("name.lowerAscii() in params.names") ? [] : undefined);

test("bringing in the old list finds an item named beyond ASCII in another case", async () => {
  const { value, calls } = await run("import_old_list", {}, oldList(["éclair"], ["Éclair"]), {}, cLocale);
  assert.deepEqual([value, made(calls, "create").map(([table, values]) => [table, values.item ?? values.name])], [{ notify: "Brought in 1 from your old list." }, [["shopping_wants", "1"]]]);
});

test("bringing in the old list adds nothing already on the list, and ticks it off", async () => {
  const { value, calls } = await run("import_old_list", {}, oldList(["Milk"], ["Milk"], [want({})]));
  assert.deepEqual([value, made(calls, "create"), made(calls, "update")], [{ notify: "Brought in 0 from your old list." }, [], [["list_items", "1", { done: true }]]]);
});

test("taking off a name beyond ASCII typed in another case takes that thing off", async () => {
  const records = { shopping_items: [{ name: "Éclair" }], shopping_wants: [want({ name: "Bread" }), want({ name: "Éclair" })] };
  const { value, calls } = await run("take_off", { item: "éclair" }, records, {}, cLocale);
  assert.deepEqual([value, made(calls, "update")], [{ notify: "Taken off the list: Éclair." }, [["shopping_wants", "2", { removed: true }]]]);
});

test("adding a name beyond ASCII typed in another case finds its item", async () => {
  const { value, calls } = await run("add", { text: "éclair" }, { shopping_items: [{ name: "Éclair", section: "Bakery" }], shopping_wants: [] }, {}, cLocale);
  assert.deepEqual([value, made(calls, "create").map(([table, values]) => [table, values.item ?? values.name])], [{ notify: "Added Éclair." }, [["shopping_wants", "1"]]]);
});

const kitchen = (purchase) => ({ shopping_items: [{ name: "Milk" }], shopping_purchases: [{ item: "1", amount: 1, used_up: false, bought_on: "2026-11-20", ...purchase }] });

test("Opened opens a thing today", async () => {
  const { calls } = await run("opened", { id: "1" }, kitchen({}));
  assert.deepEqual(made(calls, "update"), [["shopping_purchases", "1", { opened_on: TODAY }]]);
});

test("Opened on a thing open already keeps the day it was opened", async () => {
  const { value, calls } = await run("opened", { id: "1" }, kitchen({ opened_on: "2026-11-25" }));
  assert.deepEqual([value, made(calls, "update")], [{}, []]);
});

test("Opened's Undo makes a thing unopened again", async () => {
  const { calls } = await run("not_opened", { id: "1" }, kitchen({ opened_on: TODAY }));
  assert.deepEqual(made(calls, "update"), [["shopping_purchases", "1", { opened_on: null }]]);
});

test("Remove's Undo puts the thing back on the list", async () => {
  const { calls } = await run("keep_on_list", { id: "1" }, { shopping_wants: [want({ removed: true })] });
  assert.deepEqual(made(calls, "update"), [["shopping_wants", "1", { removed: false }]]);
});

/** The notices a job sends, each its notify.member argument, answered as sent. */
async function sent(script, records) {
  const notices = [];
  const { value } = await run(script, {}, records, { notify: { member: { ok: true } } }, (group, operation, args) => {
    if (group === "notify") notices.push([operation, args[0]]);
  });
  return { value, notices };
}

test("the morning Use first note goes to the home's owners, in the words it returns", async () => {
  const records = { shopping_items: [{ name: "Milk", open_days: 5 }], shopping_purchases: [{ item: "1", amount: 1, used_up: false, bought_on: "2026-11-24", opened_on: "2026-11-25" }] };
  const { value, notices } = await sent("due_first_daily", records);
  assert.deepEqual([value, notices], [{ text: "Use first: Milk 1 day left" }, [["member", { to: "owners", text: "Use first: Milk 1 day left" }]]]);
});

test("the Monday running-low note goes to the home's owners, in the words it returns", async () => {
  const { value, notices } = await sent("running_low_weekly", runningOut(1, () => "Bread"));
  assert.deepEqual([value, notices], [{ text: "Running low: Bread runs out today" }, [["member", { to: "owners", text: "Running low: Bread runs out today" }]]]);
});

// What a caller sends is held to what a person could type: a running-low thing's Add (its amount given) keeps its name
// to 100 characters as typed text does, and a tick off the list buys a sane number of a thing, else one.
test("a thing added with its amount given keeps its name to 100 characters", async () => {
  const records = { shopping_items: [], shopping_wants: [] };
  const { calls } = await run("add", { text: "b".repeat(150), amount: 2 }, records);
  const names = made(calls, "create").map(([table, values]) => [table, values.name]);
  assert.deepEqual(names, [["shopping_items", `B${"b".repeat(99)}`], ["shopping_wants", `B${"b".repeat(99)}`]]);
});

test("a tick off the list with an amount below one or past a thousand buys one", async () => {
  const records = { shopping_items: [{ name: "Milk" }], shopping_wants: [] };
  const amounts = [];
  for (const amount of [-50, 0.5 - 1, 1e308, 1001]) {
    const { calls } = await run("bought", { item: "1", amount }, records);
    amounts.push(...made(calls, "create").map(([, values]) => values.amount));
  }
  assert.deepEqual(amounts, [1, 1, 1, 1]);
});
