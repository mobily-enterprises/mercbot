import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { toIds } from "../../packages/apps/src/shared/definitions.js";
import { removeFieldFromApp } from "../../packages/apps/src/shared/removal.js";
import { everyOf } from "../../packages/apps/src/shared/rhythm.js";
import { orderStops } from "../../packages/apps/src/shared/route.js";
import { field } from "../support/appFields.mjs";

// How often something runs out, in the data queries, and the order to walk a place in (D-164).
const tables = [{
  id: "t_buys",
  key: "buys",
  label: "Purchases",
  obsolete: false,
  fields: [
    field("f_item", "item", "text"),
    field("f_on", "bought_on", "date"),
    field("f_at", "bought_at", "datetime"),
    field("f_qty", "qty", "number"),
    field("f_note", "note", "text"),
    field("f_twice", "twice", "number", { formula: "=qty * 2" })
  ]
}];
const appWith = (query) => ({ home: "list", screens: { list: { data: { often: { from: "buys", ...query } }, content: [{ type: "text", value: "Hi" }] } } });
const problems = (query) => checkApp(appWith(query), tables).map((error) => `${error.path}: ${error.message}`);

test("every needs groupBy: how often is worked out per group", () => {
  assert.deepEqual(problems({ every: { date: "bought_on" } }), ["screens.list.data.often.every: needs groupBy: how often is worked out for each group."]);
});

test("every's date must be a date field", () => {
  assert.deepEqual(problems({ groupBy: "item", every: { date: "note" } }), ['screens.list.data.often.every.date: must name a date field of Purchases, e.g. "bought_on".']);
  assert.deepEqual(problems({ groupBy: "item", every: { date: "bought_at" } }), ['screens.list.data.often.every.date: must name a date field of Purchases, e.g. "bought_on".'], "a date and time isn't a day");
});

test("every's amount must be a stored number field", () => {
  assert.deepEqual(problems({ groupBy: "item", every: { date: "bought_on", amount: "note" } }), ["screens.list.data.often.every.amount: must name a number or money field of Purchases that isn't calculated."]);
  assert.deepEqual(problems({ groupBy: "item", every: { date: "bought_on", amount: "twice" } }), ["screens.list.data.often.every.amount: must name a number or money field of Purchases that isn't calculated."]);
});

test("every has only date and amount, and goes with neither a period, a sum nor an average", () => {
  assert.deepEqual(problems({ groupBy: "item", every: { date: "bought_on", when: "x" } }), ['screens.list.data.often.every.when: "when" isn\'t a setting of every: it has date and amount.']);
  assert.deepEqual(problems({ groupBy: "item", sum: "qty", every: { date: "bought_on" } }), ["screens.list.data.often.every: gives each group's count, last date, usual days and due date, so it doesn't go with sum."]);
  assert.deepEqual(problems({ groupBy: "item", every: "bought_on" }), ['screens.list.data.often.every: is { date: "<date field>", amount?: "<number field>" }.']);
});

test("a well-formed every passes, and its fields are stored by id", () => {
  const query = { groupBy: "item", every: { date: "bought_on", amount: "qty" } };
  assert.deepEqual(problems(query), []);
  assert.deepEqual(toIds(appWith(query), tables).definition.screens.list.data.often.every, { date: "f_on", amount: "f_qty" });
});

test("a public screen's every needs its date and amount in what visitors may read", () => {
  // The gate refuses a visitor's every over fields they can't read, so the save check says so first.
  const publicWith = (read) => ({
    public: { home: "list", signIn: "none", tables: { buys: { can: ["list"], rows: "all", read } } },
    ...appWith({ groupBy: "item", every: { date: "bought_on", amount: "qty" } }),
    screens: { list: { ...appWith({ groupBy: "item", every: { date: "bought_on", amount: "qty" } }).screens.list, public: true } }
  });
  assert.deepEqual(checkApp(publicWith(["item", "bought_on", "qty"]), tables), []);
  assert.deepEqual(checkApp(publicWith(["item"]), tables).map((error) => `${error.path}: ${error.message}`), [
    'screens.list.data.often.every.date: visitors can\'t read buys.bought_on: add "bought_on" to public.tables.buys.read.',
    'screens.list.data.often.every.amount: visitors can\'t read buys.qty: add "qty" to public.tables.buys.read.'
  ]);
});

test("removing every's date field takes its query away, and its amount field leaves each purchase as one", () => {
  const stored = toIds(appWith({ groupBy: "item", every: { date: "bought_on", amount: "qty" } }), tables).definition;
  const withoutAmount = removeFieldFromApp(stored, "f_qty");
  assert.deepEqual(withoutAmount.definition.screens.list.data.often, { from: "t_buys", groupBy: "f_item", every: { date: "f_on" } });
  assert.deepEqual(withoutAmount.changes, [{ screen: "list", kind: "total", label: "often" }]);
  const withoutDate = removeFieldFromApp(stored, "f_on");
  assert.equal(withoutDate.definition.screens.list.data.often, undefined);
  assert.deepEqual(withoutDate.changes, [{ screen: "list", kind: "totals", label: "often" }]);
});

test("how often: the purchases before the last, over the days from the first to the last", () => {
  // No amount: each purchase is one. 2 used up over 16 days: 0.125 a day, so one lasts 8 days, and the last is due 8 on.
  const rows = [
    { item: "milk", day: "2026-01-01" }, { item: "milk", day: "2026-01-09" }, { item: "milk", day: "2026-01-17" },
    { item: "eggs", day: "2026-01-05" },
    { item: "rice", day: "2026-01-02" }, { item: "rice", day: "2026-01-02" }
  ];
  assert.deepEqual(everyOf(rows, { groupBy: "item", date: "day" }), [
    { key: "milk", count: 3, last: "2026-01-17", perDay: 0.125, usualDays: 8, lastsDays: 8, dueOn: "2026-01-25" },
    { key: "eggs", count: 1, last: "2026-01-05", perDay: null, usualDays: null, lastsDays: null, dueOn: null },
    { key: "rice", count: 2, last: "2026-01-02", perDay: null, usualDays: null, lastsDays: null, dueOn: null }
  ]);
});

test("how often, by amount: 2 cartons, then 2 four days on, then 3 four days later last 6 days", () => {
  // 4 cartons used over 8 days: 0.5 a day, one lasts 2 days, the last 3 last 6, so they run out on day 14.
  const rows = [
    { item: "milk", day: "2026-03-01", qty: 2 }, { item: "milk", day: "2026-03-05", qty: 2 }, { item: "milk", day: "2026-03-09", qty: 3 }
  ];
  assert.deepEqual(everyOf(rows, { groupBy: "item", date: "day", amount: "qty" }), [
    { key: "milk", count: 3, last: "2026-03-09", perDay: 0.5, usualDays: 2, lastsDays: 6, dueOn: "2026-03-15" }
  ]);
  // An empty amount counts as one: 1 + 2 + 2 used over 16 days, then 3 of them (9.6 days, so due 10 days on).
  const [group] = everyOf([{ item: "milk", day: "2026-02-21", qty: null }, ...rows], { groupBy: "item", date: "day", amount: "qty" });
  assert.deepEqual(group, { key: "milk", count: 4, last: "2026-03-09", perDay: 5 / 16, usualDays: 1 / (5 / 16), lastsDays: 3 / (5 / 16), dueOn: "2026-03-19" });
});

// One odd record never takes a list down (D-164): a group's figures stay within 100 years (36,500 days), an amount within
// a million billion either way, and an amount that isn't a number counts as one, as an empty one does.
const often = (amounts, days = ["2026-03-01", "2026-03-05"]) =>
  everyOf(amounts.map((qty, index) => ({ item: "x", day: days[index], qty })), { groupBy: "item", date: "day", amount: "qty" })[0];

test("a huge last amount lasts at most 36,500 days", () => {
  assert.deepEqual(often([1, 1e9], ["2026-03-01", "2026-03-03"]),
    { key: "x", count: 2, last: "2026-03-03", perDay: 0.5, usualDays: 2, lastsDays: 36500, dueOn: "2126-02-07" });
});

test("a rate too small to divide one by gives the bound, never Infinity", () => {
  // 1 / perDay is past the largest number there is; the last amount over it is still about 4 days.
  const perDay = (1e-308 + 1e-308 - 1e-308) / 4;
  assert.equal(1 / perDay, Number.POSITIVE_INFINITY);
  assert.deepEqual(often([1e-308, 1e-308]), { key: "x", count: 2, last: "2026-03-05", perDay, usualDays: 36500, lastsDays: 1e-308 / perDay, dueOn: "2026-03-09" });
});

test("a huge amount counts as a million billion, so the sums stay numbers", () => {
  assert.deepEqual(often([1.5e308, 1.5e308]), { key: "x", count: 2, last: "2026-03-05", perDay: 2.5e14, usualDays: 1 / 2.5e14, lastsDays: 4, dueOn: "2026-03-09" });
});

test("a negative last amount lasts no days, and nothing used or a negative rate gives no figures", () => {
  assert.deepEqual(often([2, -3]), { key: "x", count: 2, last: "2026-03-05", perDay: 0.5, usualDays: 2, lastsDays: 0, dueOn: "2026-03-05" });
  const none = { key: "x", count: 2, last: "2026-03-05", perDay: null, usualDays: null, lastsDays: null, dueOn: null };
  assert.deepEqual(often([0, 1]), none);
  assert.deepEqual(often([-2, 1]), none);
});

test("an amount that isn't a number, NaN or Infinity, counts as one", () => {
  const one = { key: "x", count: 2, last: "2026-03-05", perDay: 0.25, usualDays: 4, lastsDays: 4, dueOn: "2026-03-09" };
  assert.deepEqual(often([Number.NaN, 1]), one);
  assert.deepEqual(often([Number.POSITIVE_INFINITY, 1]), one);
  assert.deepEqual(often([1, Number.NEGATIVE_INFINITY]), one);
});

test("the order to walk a place: by area, then farthest from the tills first, the unplaced last", () => {
  const stops = [
    { key: "milk", area: "Dairy", areaOrder: 3, distance: 5 },
    { key: "bread", area: "Bakery", areaOrder: 1, distance: 40 },
    { key: "stamps", area: null, areaOrder: null, distance: null },
    { key: "cheese", area: "Dairy", areaOrder: 3, distance: 12 },
    { key: "rolls", area: "Bakery", areaOrder: 1, distance: 55 },
    { key: "apples", area: "Fruit", areaOrder: 2, distance: null }
  ];
  assert.deepEqual(orderStops(stops).map((stop) => stop.key), ["rolls", "bread", "apples", "cheese", "milk", "stamps"]);
  assert.deepEqual(stops.map((stop) => stop.key), ["milk", "bread", "stamps", "cheese", "rolls", "apples"], "the stops given stay as they were");
});

test("the walking order of none, one, and a stop known only by distance", () => {
  assert.deepEqual(orderStops([]), []);
  assert.deepEqual(orderStops([{ key: "a" }]), [{ key: "a" }]);
  // Within an area, a stop without a distance comes after those with one; unplaced stops keep their order.
  const ordered = orderStops([
    { key: "x", distance: 3 }, { key: "near", areaOrder: 1, distance: 1 }, { key: "nowhere", areaOrder: 1 }, { key: "y" }, { key: "far", areaOrder: 1, distance: 9 }
  ]);
  assert.deepEqual(ordered.map((stop) => stop.key), ["far", "near", "nowhere", "x", "y"]);
});

test("the walking order of 500 stops is the order of their area, then distance down", () => {
  const stops = Array.from({ length: 500 }, (_, index) => ({ key: `s${index}`, areaOrder: index % 7, distance: (index * 37) % 101 }));
  const ordered = orderStops(stops);
  assert.equal(ordered.length, 500);
  for (let index = 1; index < ordered.length; index += 1) {
    const [before, after] = [ordered[index - 1], ordered[index]];
    assert.ok(before.areaOrder < after.areaOrder || (before.areaOrder === after.areaOrder && before.distance >= after.distance), `${before.key} before ${after.key}`);
  }
});

test("the walking order refuses what isn't a list of stops", () => {
  assert.throws(() => orderStops("milk"), { message: "route.order takes a list of stops: [{ key, area, areaOrder, distance }]." });
  assert.throws(() => orderStops([1]), { message: "route.order: each stop is an object, like { key, area, areaOrder, distance }." });
  assert.throws(() => orderStops(Array.from({ length: 1001 }, () => ({}))), { message: "route.order takes at most 1000 stops." });
});
