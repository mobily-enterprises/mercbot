import assert from "node:assert/strict";
import test, { after, before, describe, mock } from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { buildAppTools } from "../../packages/bots/src/server/appTools.js";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { CATALOG } from "../../packages/apps/src/server/tableCatalog.js";
import { expandApp } from "../../packages/apps/src/shared/library.js";

// Shopping (D-166), installed from its template on the test database: one line adds to the list, a checkbox ticks a thing
// off and keeps its purchase (a tap on the thing only opens it), its tools work out what to buy, a shop run and a shop's
// way round from what was bought, the app's bot gets the same answers through app_call, Meal planner adds to the same
// list, a home's old Shopping list comes in once, and Settings' lists open each thing's page or dialog (D-167). Its
// scripts' today() is the home's day, and this home has no time zone, so UTC's: the purchases are dated from today.

const DAY = 86400000;
const TODAY = new Date().toISOString().slice(0, 10);
const daysFrom = (days) => new Date(Date.parse(`${TODAY}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
// A part's place as the runtime presses it ("content/4/content/1"), inside another part too (the supporting pane, a row).
const pathIn = (nodes, found, at) => {
  for (const [index, node] of (nodes || []).entries()) {
    if (found(node)) return `${at}/${index}`;
    const inner = node.type === "dialog" ? null : pathIn(node.content, found, `${at}/${index}/content`);
    if (inner) return inner;
  }
  return null;
};
// A template's screens as they run: its records pieces as the parts they stand for (D-177), its own tables beside the
// shared ones, as the home has them once it's installed.
const contentAt = (key, screen, found) => {
  const template = __testables.TEMPLATES.find((entry) => entry.key === key);
  const tables = [...CATALOG.values(), ...(template.tables || []).filter((table) => !CATALOG.has(table.key))];
  return pathIn(expandApp(template.definition, tables).screens[screen].content, found, "content");
};
const LIST_ADD = contentAt("shopping_list", "list", (part) => part.type === "input");
const LIST_WANTS = contentAt("shopping_list", "list", (part) => part.rows === "=data.wants");
const LIST_HOW_MANY = contentAt("shopping_list", "list", (part) => part.key === "how_many");
const LIST_LOW = contentAt("shopping_list", "list", (part) => part.rows === "=data.low");
const LIST_GOT = contentAt("shopping_list", "list", (part) => part.rows === "=data.got");
const LIST_BRING = contentAt("shopping_list", "list", (part) => part.label === "Bring in your old list");
const LIST_WHERE = contentAt("shopping_list", "list", (part) => part.key === "where");
const RUN_WAYS = contentAt("shopping_list", "run", (part) => part.rows === "=data.shopping_shops_shown");
const ROUTE = contentAt("shopping_list", "shop", (part) => part.rows === "=data.route");
const ITEMS_LIST = contentAt("shopping_list", "items", (part) => part.type === "list");
const ITEMS_FAB = contentAt("shopping_list", "items", (part) => part.type === "fab");
const ITEMS_ADD = contentAt("shopping_list", "items", (part) => part.key === "add_shopping_items");
const ITEM_PLACES = contentAt("shopping_list", "item", (part) => part.rows === "=data.shopping_item_shops_shown");
const ITEM_ADD_PLACE = contentAt("shopping_list", "item", (part) => part.key === "add_place");
const ITEM_EDIT_PLACE = contentAt("shopping_list", "item", (part) => part.key === "edit_shopping_item_shops");
const ITEM_BAR = contentAt("shopping_list", "item", (part) => part.type === "actions");
const SHOPS_LIST = contentAt("shopping_list", "shops", (part) => part.type === "list");
const SHOP_BAR = contentAt("shopping_list", "shop_page", (part) => part.type === "actions");
const UNITS_LIST = contentAt("shopping_list", "units", (part) => part.type === "list");
const UNITS_FAB = contentAt("shopping_list", "units", (part) => part.type === "fab");
const UNITS_ADD = contentAt("shopping_list", "units", (part) => part.key === "add_shopping_units");
const UNITS_RENAME = contentAt("shopping_list", "units", (part) => part.key === "edit_shopping_units");
const MEAL_ADD = contentAt("meal_planner", "meal", (part) => part.type === "input");
const MEAL_TO_GET = contentAt("meal_planner", "shopping", (part) => part.rows === "=data.toGet");
const MEAL_GOT = contentAt("meal_planner", "shopping", (part) => part.rows === "=data.got");

// One home, both apps installed and published once, and its steps in order, each its own test: each step goes on from
// the list the one before left, as a person's would.
describe("Shopping, from one typed line to a shop's way round, and Pantry saying the same", () => {
  const cleanup = cleanupStack({ after });
  const slug = "shopping";
  let knex, capability, userId, options, gate, runtime, registry, ctx, bag, coles, aldi, fishmonger, milk, coffee, bananas, batteries, ids;
  const make = (table, values) => gate.create(ctx, table, values);
  const item = async (name, values) => make("shopping_items", { name, ...values });
  const press = (screen, path, extra = {}) => runtime.action(ctx, { slug, version: "live", screen, path, ...extra });
  const typed = (text) => press("list", `${LIST_ADD}/onEnter`, { typed: text });
  const query = (screen, name, extra = {}) => runtime.query(ctx, { slug, version: "live", screen, query: name, ...extra });
  // The List's rows (list_rows, D-308) say no amount as 0 and no unit as "": here both as none.
  const wants = async () => (await query("list", "wants")).records.map((row) => [row.name, row.amount || null, row.unit || null]);
  const wantRow = async (name) => (await query("list", "wants")).records.find((row) => row.name === name);
  const purchases = async (of) => (await gate.read(ctx, "shopping_purchases", { sort: [{ field: ids["shopping_purchases.bought_on"], desc: true }], page: { size: 100 } })).records.filter((record) => record[ids["shopping_purchases.item"]]?.id === of.id);

  before(async () => {
    // Today stands still at noon of TODAY, the day the purchases are dated from, which the scripts' today() is too.
    mock.timers.enable({ apis: ["Date"], now: Date.parse(`${TODAY}T12:00:00Z`) });
    cleanup.after(() => mock.timers.reset());
    const home = await appsHome(cleanup, { slug: "apps-shopping" });
    ({ knex, apps: capability, userId, options } = home);
    ({ gate, runtime, registry } = capability);
    ctx = home.ctx({ type: "person", id: String(userId), name: "Pat" });
    for (const key of ["shopping_list", "meal_planner"]) {
      const installed = await capability.installTemplate(ctx, key, {});
      assert.deepEqual(installed.errors, [], key);
      await capability.apps.publish(ctx.actor, installed.app.slug, {}, options);
    }
    const carton = await make("shopping_units", { name: "carton" });
    bag = await make("shopping_units", { name: "bag" });
    coles = await make("shopping_shops", { name: "Coles", position: 1 });
    aldi = await make("shopping_shops", { name: "Aldi", position: 2 });
    fishmonger = await make("shopping_shops", { name: "Fishmonger", position: 3 });
    milk = await item("Milk", { unit: carton.id, section: "Dairy" });
    coffee = await item("Coffee", { unit: bag.id, section: "Pantry" });
    bananas = await item("Bananas", { section: "Fruit and veg" });
    const fish = await item("Fish", { section: "Fish" });
    batteries = await item("Batteries", { section: "Household" });
    for (const [of, shop, preference, area, distance, note] of [
      [milk, coles, 1, "Fridges at the back", 70, "Only non-organic"], [milk, aldi, 2, "Fridges", 30, null],
      [coffee, coles, 1, "Aisle 5", 40, "Beans, not ground"], [bananas, aldi, 1, "Veggie section", 45, null], [bananas, coles, 2, "Fruit and veg", 60, null],
      [batteries, coles, 1, "At the tills", 0, null], [fish, fishmonger, 1, null, null, "Ask for the fresh ones"]
    ]) await make("shopping_item_shops", { item: of.id, shop: shop.id, preference, area, distance, note });
    // Coffee: a bag every 14 days, the last 14 days ago, so it runs out today. Bananas: a bunch a week, the last 6 days ago.
    for (const [of, days, amount] of [[coffee, -28, 1], [coffee, -14, 1], [bananas, -20, 1], [bananas, -13, 1], [bananas, -6, 1]]) {
      await make("shopping_purchases", { item: of.id, amount, bought_on: daysFrom(days) });
    }
    ids = Object.fromEntries((await registry.loadTables(options)).flatMap((table) => table.fields.map((field) => [`${table.key}.${field.key}`, field.id])));
  });

  test("one typed line adds to the list: a known item with how many, a new name as a new item", async () => {
    assert.deepEqual((await typed("2 milk")).effects, [{ notify: "Added Milk (2 cartons)." }]);
    assert.deepEqual((await typed("Fish")).effects, [{ notify: "Added Fish." }]);
    assert.deepEqual((await typed("batteries")).effects, [{ notify: "Added Batteries." }]);
    assert.deepEqual((await typed("rice x3")).effects, [{ notify: "Added Rice (3), new to your items: say where to buy it in Settings." }]);
    assert.deepEqual(await wants(), [["Milk", 2, "carton"], ["Fish", null, null], ["Batteries", null, null], ["Rice", 3, null]]);
    assert.equal((await gate.read(ctx, "shopping_items", {})).records.length, 6, "Rice is one of the items now");
  });

  test("a tap on a thing opens its How many, buying nothing, and Save there changes how many", async () => {
    const rice = await wantRow("Rice");
    assert.deepEqual((await press("list", `${LIST_WANTS}/onOpen`, { row: rice })).effects, [{ set: { state: "picked", value: rice.id } }, { openDialog: "how_many" }]);
    assert.deepEqual(await wants(), [["Milk", 2, "carton"], ["Fish", null, null], ["Batteries", null, null], ["Rice", 3, null]], "still on the list, unticked");
    assert.equal((await gate.read(ctx, "shopping_purchases", {})).total, 5, "no purchase kept");
    const save = await press("list", `${LIST_HOW_MANY}/content/0/buttons/0/do`, { values: { amount: 5 }, state: { picked: rice.id } });
    assert.deepEqual(save.effects, [{ closeDialog: "how_many" }]);
    assert.deepEqual((await wants()).find(([name]) => name === "Rice"), ["Rice", 5, null]);
  });

  test("a swipe takes a thing off the list, and Undo puts it back", async () => {
    const rice = await wantRow("Rice");
    assert.deepEqual((await press("list", `${LIST_WANTS}/swipe/do`, { row: rice })).effects, [{ notify: "Taken off the list: Rice." }], "with Undo in its snackbar");
    assert.equal((await wants()).some(([name]) => name === "Rice"), false);
    await press("list", `${LIST_WANTS}/swipe/undo`, { row: rice });
    assert.equal((await wants()).some(([name]) => name === "Rice"), true);
    await press("list", `${LIST_WANTS}/swipe/do`, { row: rice });
  });

  // Ticked with the shop it's got at picked above the list (D-308).
  const tickBatteries = async () => press("list", `${LIST_WANTS}/leading/checkbox/do`, { row: await wantRow("Batteries"), state: { shop: coles.id } });
  test("a tick with no shop picked asks Which shop?, saying where it goes, and Save keeps it at the thing's usual shop", async () => {
    const row = await wantRow("Batteries");
    assert.deepEqual((await press("list", `${LIST_WANTS}/leading/checkbox/do`, { row, state: { shop: "" } })).effects, [{ set: { state: "picked", value: row.id } }, { openDialog: "where" }]);
    assert.deepEqual(await purchases(batteries), [], "nothing bought until Save");
    assert.equal((await query("list", "went", { state: { picked: row.id } })).record.sentence, "You're not set in a shop, so Batteries goes in at Coles — where you usually buy it.");
    assert.deepEqual((await press("list", `${LIST_WHERE}/content/2/do`, { state: { picked: row.id, where: "" } })).effects, [{ notify: "Got Batteries." }, { closeDialog: "where" }]);
    const [bought] = await purchases(batteries);
    assert.deepEqual([bought[ids["shopping_purchases.shop"]]?.id, bought[ids["shopping_purchases.bought_on"]]], [coles.id, TODAY]);
    const got = (await query("list", "got")).records.find((record) => record.name === "Batteries");
    await press("list", `${LIST_GOT}/leading/checkbox/undo`, { row: got.id });
    assert.deepEqual(await purchases(batteries), [], "put back, for the next test");
  });

  test("a checkbox ticks a thing off as bought today, at the shop picked above the list", async () => {
    assert.deepEqual((await tickBatteries()).effects.at(-1), { notify: "Got Batteries." });
    const [bought] = await purchases(batteries);
    assert.deepEqual([bought[ids["shopping_purchases.shop"]]?.id, bought[ids["shopping_purchases.amount"]], bought[ids["shopping_purchases.bought_on"]]], [coles.id, 1, TODAY]);
    assert.deepEqual((await query("list", "got")).records.map((record) => record.name), ["Batteries"], "got today");
  });

  test("a tick's Undo on the list puts the thing back on it and its purchase away", async () => {
    const row = (await query("list", "got")).records.find((record) => record.name === "Batteries");
    assert.deepEqual((await press("list", `${LIST_WANTS}/leading/checkbox/undo`, { row })).effects, [{ notify: "Back on the list: Batteries." }]);
    assert.deepEqual([(await query("list", "got")).records, await purchases(batteries)], [[], []]);
    assert.equal((await wants()).some(([name]) => name === "Batteries"), true);
    assert.deepEqual((await tickBatteries()).effects.at(-1), { notify: "Got Batteries." }, "ticked again, as the rest of the walk-through expects");
  });

  test("unticking a thing in Got today puts it back on the list and its purchase away", async () => {
    const [got] = (await query("list", "got")).records;
    assert.deepEqual((await press("list", `${LIST_GOT}/leading/checkbox/undo`, { row: got.id })).effects, [{ notify: "Back on the list: Batteries." }]);
    assert.deepEqual([(await query("list", "got")).records, await purchases(batteries)], [[], []]);
    assert.equal((await wants()).some(([name]) => name === "Batteries"), true);
    assert.deepEqual((await tickBatteries()).effects.at(-1), { notify: "Got Batteries." }, "ticked again, as the rest of the walk-through expects");
    assert.equal((await purchases(batteries)).length, 1);
  });

  test("to_buy is the list, then what runs out within two days, exactly", async () => {
    const low = (await query("list", "low")).records;
    assert.deepEqual(low, [
      { item: "Coffee", amount: 1, unit: "bag", why: "Running low", when: "Runs out today", dueOn: TODAY, lastsDays: 14 },
      { item: "Bananas", amount: 1, unit: "", why: "Running low", when: "Runs out tomorrow", dueOn: daysFrom(1), lastsDays: 7 }
    ]);
  });

  const runRows = [
    { heading: "At Coles", shop: "Coles", item: "Milk", amount: 2, unit: "carton", why: "On the list", note: "Only non-organic", area: "Fridges at the back", elsewhere: "" },
    { heading: "At Coles", shop: "Coles", item: "Coffee", amount: 1, unit: "bag", why: "Running low", note: "Beans, not ground", area: "Aisle 5", elsewhere: "" },
    { heading: "At Aldi", shop: "Aldi", item: "Bananas", amount: 1, unit: "", why: "Running low", note: "", area: "Veggie section", elsewhere: "" },
    { heading: "You'll miss these", shop: null, item: "Fish", amount: null, unit: "", why: "On the list", note: "", area: "", elsewhere: "Fishmonger" }
  ];
  test("a shop run for two shops: each thing at its first choice of them, then what they don't sell and where it's sold", async () => {
    const run = await query("run", "run", { state: { chosen: `${aldi.id},${coles.id}` } });
    assert.deepEqual(run.records, runRows);
  });

  test("a shop run lists the way round each shop picked, in the shops' order, each opening it", async () => {
    const going = (await query("run", "going", { state: { chosen: `${aldi.id},${coles.id}` } })).records;
    assert.deepEqual(going.map((row) => row.name), ["Coles", "Aldi"]);
    const opened = await press("run", `${RUN_WAYS}/onOpen`, { row: aldi.id, state: { chosen: `${aldi.id},${coles.id}` } });
    assert.deepEqual(opened.effects, [{ go: { screen: "shop", params: { id: aldi.id } } }]);
  });

  const routeRows = () => [
    { step: 1, area: "Fridges at the back", item: "Milk", amount: 2, unit: "carton", why: "On the list", note: "Only non-organic", itemId: milk.id },
    { step: 2, area: "Fruit and veg", item: "Bananas", amount: 1, unit: "", why: "Running low", note: "", itemId: bananas.id, wantId: null },
    { step: 3, area: "Aisle 5", item: "Coffee", amount: 1, unit: "bag", why: "Running low", note: "Beans, not ground", itemId: coffee.id, wantId: null }
  ];
  test("a shop's way round goes area by area from the farthest from the tills", async () => {
    const route = (await query("shop", "route", { params: { id: coles.id } })).records;
    const walk = route.filter((row) => row.why !== "Got today");
    assert.deepEqual(walk.map(({ wantId, ...row }) => (row.why === "On the list" ? row : { ...row, wantId })), routeRows());
    const milkWant = (await query("list", "wants")).records.find((row) => row.name === "Milk");
    assert.equal(route[0].wantId, milkWant.id, "the thing on the list says which");
    // Batteries, ticked on the list and sold only here, was got here today: it ends the way round, ticked.
    assert.deepEqual(route.filter((row) => row.why === "Got today").map(({ wantId, ...row }) => row), [
      { step: null, area: "Got here today", item: "Batteries", amount: null, unit: "", why: "Got today", note: "", itemId: batteries.id }
    ]);
  });

  test("Pantry's app_call answers what the screens show, for the shop it's named", async () => {
    const bot = buildAppTools({ apps: capability, directory: { findBot: async () => ({ name: "Pantry" }) }, call: options, botId: "1", chatBotId: null, userId, isBuilder: false, appSlug: slug, after: [], attempted: [], via: null });
    const answer = (call) => JSON.parse(call.result.split("\n")[1]);
    const screen = (await query("shop", "route", { params: { id: coles.id } })).records;
    assert.deepEqual(answer(await bot.appCall.execute({ tool: "shop_route", input: { shop: "Coles" } }, {})), screen);
    assert.deepEqual(answer(await bot.appCall.execute({ tool: "shop_run", input: { shops: ["Coles", "Aldi"] } }, {})), runRows);
    const all = answer(await bot.appCall.execute({ tool: "to_buy", input: {} }, {}));
    assert.deepEqual(all.map((row) => [row.item, row.why]), [["Milk", "On the list"], ["Fish", "On the list"], ["Coffee", "Running low"], ["Bananas", "Running low"]]);
  });

  test("reading the list, a shop run and a way round costs the same with a few items and with a home's hundreds", async () => {
    const read = async () => {
      await query("list", "low");
      await query("run", "run", { state: { chosen: `${aldi.id},${coles.id}` } });
      await query("shop", "route", { params: { id: coles.id } });
    };
    // The home's tables are kept for 5 seconds (registry.js TRUST_MS): read them afresh just before each count, so their
    // refresh never lands inside one count and not the other.
    const counted = async () => {
      await registry.changed(options, { inPlace: true });
      await registry.loadTables(options);
      return queriesDuring(knex, read);
    };
    await read();
    const few = await counted();
    await gate.importRecords(ctx, "shopping_items", Array.from({ length: 300 }, (_, index) => ({ [ids["shopping_items.name"]]: `Thing ${index}` })));
    const thingIds = [];
    for (let number = 1; number <= 4; number += 1) {
      const { records } = await gate.read(ctx, "shopping_items", { page: { size: 100, number } });
      thingIds.push(...records.filter((record) => String(record[ids["shopping_items.name"]]).startsWith("Thing ")).map((record) => record.id));
    }
    assert.equal(thingIds.length, 300);
    // Each bought twice a month apart, long ago enough to run out next year: nothing new is due.
    for (const day of [daysFrom(-40), daysFrom(-10)]) {
      await gate.importRecords(ctx, "shopping_purchases", thingIds.map((id) => ({
        [ids["shopping_purchases.item"]]: String(id), [ids["shopping_purchases.amount"]]: "12", [ids["shopping_purchases.bought_on"]]: day
      })));
    }
    assert.equal(await counted(), few);
  });

  test("a tick on a shop's way round ticks a thing off as bought at that shop, on the list or not", async () => {
    const route = (await query("shop", "route", { params: { id: coles.id } })).records;
    for (const row of [route[0], route[2]]) await press("shop", `${ROUTE}/leading/checkbox/do`, { row, params: { id: coles.id } });
    const after = (await query("shop", "route", { params: { id: coles.id } })).records;
    assert.deepEqual(after.map((row) => [row.item, row.area]), [["Bananas", "Fruit and veg"], ["Batteries", "Got here today"], ["Coffee", "Got here today"], ["Milk", "Got here today"]]);
    const shopOf = async (of) => (await purchases(of)).filter((record) => record[ids["shopping_purchases.bought_on"]] === TODAY).map((record) => record[ids["shopping_purchases.shop"]]?.id);
    assert.deepEqual([await shopOf(milk), await shopOf(coffee)], [[coles.id], [coles.id]]);
    assert.equal((await wants()).some(([name]) => name === "Milk"), false, "Milk is ticked off the list");
  });

  test("a thing ticked on a shop's way round stays there, ticked, and unticking it puts it back", async () => {
    const route = async () => (await query("shop", "route", { params: { id: coles.id } })).records;
    const ticked = (await route()).filter((row) => row.area === "Got here today");
    const [coffeeRow, milkRow] = ["Coffee", "Milk"].map((name) => ticked.find((row) => row.item === name));
    const untick = (row) => press("shop", `${ROUTE}/leading/checkbox/undo`, { row, params: { id: coles.id } });
    const boughtToday = async (of) => (await purchases(of)).filter((record) => record[ids["shopping_purchases.bought_on"]] === TODAY).length;
    assert.deepEqual((await untick(milkRow)).effects, [{ notify: "Back on the list: Milk." }]);
    assert.deepEqual((await untick(coffeeRow)).effects, [{ notify: "Put back: Coffee." }]);
    assert.deepEqual([await boughtToday(milk), await boughtToday(coffee)], [0, 0], "their purchases are put away");
    assert.deepEqual((await wants()).find(([name]) => name === "Milk"), ["Milk", 2, "carton"], "Milk is back on the list");
    const back = await route();
    assert.deepEqual(back.map((row) => [row.item, row.why]), [["Milk", "On the list"], ["Bananas", "Running low"], ["Coffee", "Running low"], ["Batteries", "Got today"]]);
    for (const row of [back[0], back[2]]) await press("shop", `${ROUTE}/leading/checkbox/do`, { row, params: { id: coles.id } });
  });

  test("a running-low thing's Add puts it on the list with as many as last time", async () => {
    const [bananasRow] = (await query("list", "low")).records;
    assert.equal(bananasRow.item, "Bananas");
    assert.deepEqual((await press("list", `${LIST_LOW}/leading/checkbox/do`, { row: bananasRow })).effects, [{ notify: "Added Bananas (1)." }]);
    assert.deepEqual((await wants()).find(([name]) => name === "Bananas"), ["Bananas", 1, null]);
    assert.deepEqual((await query("list", "low")).records, [], "on the list, it's not suggested");
  });

  test("Meal planner adds to the same list, finding the item by its name or making it", async () => {
    const meal = await make("meals", { dish: "Lasagne", day: TODAY });
    const add = (text) => runtime.action(ctx, { slug: "meal-planner-and-shopping-list", version: "live", screen: "meal", path: `${MEAL_ADD}/onEnter`, typed: text, params: { id: meal.id } });
    assert.deepEqual((await add("2 courgettes")).effects, [{ notify: "Added Courgettes (2), new to your items: say where to buy it in Shopping." }]);
    assert.deepEqual((await add("fish")).effects, [{ notify: "Fish is on the list already." }]);
    const forMeal = (await runtime.query(ctx, { slug: "meal-planner-and-shopping-list", version: "live", screen: "meal", query: "needs", params: { id: meal.id } })).records.map((row) => row.name);
    assert.deepEqual(forMeal, ["Courgettes", "Fish"]);
    assert.equal((await wants()).some(([name]) => name === "Courgettes"), true, "on Shopping's list");
    assert.equal((await gate.read(ctx, "shopping_items", { where: null })).total, 307, "Fish wasn't made twice");
  });

  test("Meal planner's Shopping list ticks a thing off, and unticking it in Got today puts it back", async () => {
    const meals = { slug: "meal-planner-and-shopping-list", version: "live", screen: "shopping" };
    const toGet = async () => (await runtime.query(ctx, { ...meals, query: "toGet" })).records;
    const got = async () => (await runtime.query(ctx, { ...meals, query: "got" })).records;
    const courgettes = (await toGet()).find((row) => row.name === "Courgettes");
    assert.deepEqual((await runtime.action(ctx, { ...meals, path: `${MEAL_TO_GET}/leading/checkbox/do`, row: courgettes.id })).effects, [{ notify: "Got Courgettes." }]);
    assert.deepEqual((await got()).map((row) => row.name), ["Batteries", "Courgettes", "Milk"], "what the home got today, from either app");
    const ticked = (await got()).find((row) => row.name === "Courgettes");
    assert.deepEqual((await runtime.action(ctx, { ...meals, path: `${MEAL_GOT}/leading/checkbox/undo`, row: ticked.id })).effects, [{ notify: "Back on the list: Courgettes." }]);
    assert.deepEqual([(await toGet()).some((row) => row.name === "Courgettes"), (await purchases(courgettes.item)).length], [true, 0], "back on the list, its purchase put away");
  });

  test("a home's old Shopping list comes in once, and only once", async () => {
    for (const values of [{ kind: "shopping", title: "Eggs", quantity: 6, group: "Dairy" }, { kind: "shopping", title: "fish" }, { kind: "shopping", title: "Old", done: true }, { kind: "packing", title: "Socks" }]) {
      await make("list_items", values);
    }
    assert.equal((await query("list", "old")).records.length, 1, "the button shows");
    assert.deepEqual((await press("list", `${LIST_BRING}/do`)).effects, [{ notify: "Brought in 1 from your old list." }]);
    assert.deepEqual((await wants()).find(([name]) => name === "Eggs"), ["Eggs", 6, null]);
    assert.equal((await query("list", "old")).records.length, 0, "the button goes");
    const before = (await wants()).length;
    assert.deepEqual((await press("list", `${LIST_BRING}/do`)).effects, [{ notify: "Your old list is in already." }]);
    assert.equal((await wants()).length, before);
    const socks = (await gate.read(ctx, "list_items", {})).records.filter((record) => record[ids["list_items.kind"]] === "packing");
    assert.equal(socks[0][ids["list_items.done"]] ?? null, null, "other lists stay as they are");
  });

  test("a long list is never cut short: what to buy, a shop run and a way round read all of it", async () => {
    // The screens' own reads (a bot's answer is cut at its length limit, and says so).
    const extras = (rows) => rows.filter((row) => String(row.item).startsWith("Extra ")).length;
    await gate.importRecords(ctx, "shopping_wants", Array.from({ length: 150 }, (_, index) => ({
      [ids["shopping_wants.name"]]: `Extra ${index}`, [ids["shopping_wants.item"]]: String(milk.id), [ids["shopping_wants.added"]]: TODAY
    })));
    assert.equal(extras((await query("run", "run", { state: { chosen: String(coles.id) } })).records), 150);
    assert.equal(extras((await query("shop", "route", { params: { id: coles.id } })).records), 150);
  });

  test("Settings' items, shops and units each open their own page or dialog from the list", async () => {
    assert.deepEqual((await press("items", `${ITEMS_LIST}/onOpen`, { row: milk.id })).effects, [{ go: { screen: "item", params: { id: milk.id } } }]);
    assert.deepEqual((await press("shops", `${SHOPS_LIST}/onOpen`, { row: aldi.id })).effects, [{ go: { screen: "shop_page", params: { id: aldi.id } } }]);
    assert.deepEqual((await press("units", `${UNITS_LIST}/onOpen`, { row: bag.id })).effects, [{ set: { state: "shopping_units_open", value: bag.id } }, { openDialog: "edit_shopping_units" }]);
    assert.deepEqual((await query("items", "shopping_items_shown", { state: { shopping_items_search: "ban" } })).records.map((row) => row.name), ["Bananas"], "Find an item");
  });

  test("an item is added in a dialog from the FAB, and a shop to buy it at in its page's dialog", async () => {
    assert.deepEqual((await press("items", `${ITEMS_FAB}/do`)).effects, [{ openDialog: "add_shopping_items" }]);
    const added = await press("items", `${ITEMS_ADD}/content/0/buttons/0/do`, { values: { name: "Oat milk", section: "Dairy" } });
    assert.deepEqual(added.effects, [{ closeDialog: "add_shopping_items" }, { notify: "Added." }]);
    const [oat] = (await query("items", "shopping_items_shown", { state: { shopping_items_search: "oat milk" } })).records;
    assert.equal(oat.name, "Oat milk");
    const add = await press("item", `${ITEM_ADD_PLACE}/content/0/buttons/0/do`, { params: { id: oat.id }, values: { shop: aldi.id, preference: 1, note: "The barista one", area: "Fridges", distance: 30 } });
    assert.deepEqual(add.effects, [{ closeDialog: "add_place" }, { notify: "Added." }]);
    const places = async () => (await query("item", "places", { params: { id: oat.id } })).records.map((row) => [row.shop?.id, row.preference, row.note, row.area, row.distance]);
    assert.deepEqual(await places(), [[aldi.id, 1, "The barista one", "Fridges", 30]]);
    const [place] = (await query("item", "places", { params: { id: oat.id } })).records;
    assert.deepEqual((await press("item", `${ITEM_PLACES}/onOpen`, { row: place.id, params: { id: oat.id } })).effects, [{ set: { state: "shopping_item_shops_open", value: place.id } }, { openDialog: "edit_shopping_item_shops" }]);
    // Remove, with Undo in its snackbar (D-232, D-308).
    const removed = await press("item", `${ITEM_EDIT_PLACE}/content/0/buttons/1/do`, { params: { id: oat.id }, state: { shopping_item_shops_open: place.id } });
    assert.deepEqual([removed.effects, await places()], [[{ closeDialog: "edit_shopping_item_shops" }, { notify: "Removed." }], []]);
  });

  test("a unit is added from the FAB's dialog, renamed and removed in its own", async () => {
    assert.deepEqual((await press("units", `${UNITS_FAB}/do`)).effects, [{ openDialog: "add_shopping_units" }]);
    await press("units", `${UNITS_ADD}/content/0/buttons/0/do`, { values: { name: "bunch" } });
    const unitNamed = async (name) => (await query("units", "shopping_units_shown")).records.find((row) => row.name === name);
    const bunch = await unitNamed("bunch");
    await press("units", `${UNITS_RENAME}/content/0/buttons/0/do`, { values: { name: "bunches" }, state: { shopping_units_open: bunch.id } });
    assert.deepEqual((await unitNamed("bunches"))?.id, bunch.id);
    await press("units", `${UNITS_RENAME}/content/0/buttons/1/do`, { state: { shopping_units_open: bunch.id } });
    assert.deepEqual((await query("units", "shopping_units_shown")).records.map((row) => row.name), ["bag", "carton"]);
  });

  test("an item's and a shop's bar actions open their Edit, and Remove puts the record away and goes back", async () => {
    const [oat] = (await query("items", "shopping_items_shown", { state: { shopping_items_search: "oat milk" } })).records;
    assert.deepEqual((await press("item", `${ITEM_BAR}/content/0/do`, { params: { id: oat.id } })).effects, [{ openDialog: "edit_shopping_items_record" }]);
    assert.deepEqual((await press("item", `${ITEM_BAR}/content/1/do`, { params: { id: oat.id } })).effects, [{ notify: "Removed." }, { go: { screen: "items", params: {} } }]);
    assert.deepEqual((await query("items", "shopping_items_shown", { state: { shopping_items_search: "oat milk" } })).records, [], "Oat milk is put away");
    assert.deepEqual((await press("shop_page", `${SHOP_BAR}/content/0/do`, { params: { id: fishmonger.id } })).effects, [{ openDialog: "edit_shopping_shops_record" }]);
    assert.deepEqual((await press("shop_page", `${SHOP_BAR}/content/1/do`, { params: { id: fishmonger.id } })).effects, [{ notify: "Removed." }, { go: { screen: "shops", params: {} } }]);
    assert.deepEqual((await query("shops", "shopping_shops_shown")).records.map((row) => row.name), ["Coles", "Aldi"], "the Fishmonger is put away");
  });

  test("a name in another case, beyond ASCII, finds its item: typed, for a meal, or from the old list", async () => {
    const eclair = await item("Éclair", { section: "Bakery" });
    assert.deepEqual((await typed("ÉCLAIR")).effects, [{ notify: "Added Éclair." }]);
    const meal = await make("meals", { dish: "Tea", day: TODAY });
    const forMeal = await runtime.action(ctx, { slug: "meal-planner-and-shopping-list", version: "live", screen: "meal", path: `${MEAL_ADD}/onEnter`, typed: "éclair", params: { id: meal.id } });
    assert.deepEqual(forMeal.effects, [{ notify: "Éclair is on the list already." }]);
    await make("list_items", { kind: "shopping", title: "éCLAIR" });
    assert.deepEqual((await press("list", `${LIST_BRING}/do`)).effects, [{ notify: "Brought in 0 from your old list." }]);
    const named = (await query("items", "shopping_items_shown", { state: { shopping_items_search: "clair" } })).records.map((row) => [row.id, row.name]);
    assert.deepEqual(named, [[eclair.id, "Éclair"]], "one item, never a second");
    assert.deepEqual((await wants()).filter(([name]) => name === "Éclair"), [["Éclair", null, null]], "on the list once");
  });
});

// At a home's size: everything running low is read, never the first 30 of it, and Add them all takes what one run can
// write (40) and says to press again; the old list's import reads the whole list before adding to it.
test("Shopping at a home's size: all that's running low, added in runs, and the old list against a long list", async (context) => {
  // Today stands still at noon of TODAY, the day the purchases are dated from, which the scripts' today() is too.
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse(`${TODAY}T12:00:00Z`) });
  const home = await appsHome(context, { slug: "apps-shopping-size" });
  const { apps: capability, userId, options, ctx: ctxOf } = home;
  const { gate, apps, runtime, registry } = capability;
  const ctx = ctxOf({ type: "person", id: String(userId), name: "Pat" });
  const installed = await capability.installTemplate(ctx, "shopping_list", {});
  assert.deepEqual(installed.errors, []);
  await apps.publish(ctx.actor, installed.app.slug, {}, options);
  const ids = Object.fromEntries((await registry.loadTables(options)).flatMap((table) => table.fields.map((field) => [`${table.key}.${field.key}`, field.id])));
  const press = (screen, path, extra = {}) => runtime.action(ctx, { slug: "shopping", version: "live", screen, path, ...extra });
  const query = (screen, name, extra = {}) => runtime.query(ctx, { slug: "shopping", version: "live", screen, query: name, ...extra });
  const LIST_ADD_LOW = contentAt("shopping_list", "list", (part) => part.type === "row" && part.content.some((inner) => inner.label === "Add them all"));
  const ADD_ALL = `${LIST_ADD_LOW}/content/2/do`;
  const wantsCount = async () => (await gate.read(ctx, "shopping_wants", { page: { size: 1 } })).total;

  // 45 things, each bought ten days apart, the last ten days ago: each runs out today.
  await gate.importRecords(ctx, "shopping_items", Array.from({ length: 45 }, (_, index) => ({ [ids["shopping_items.name"]]: `Thing ${index}` })));
  const things = (await gate.read(ctx, "shopping_items", { page: { size: 100 } })).records.map((record) => record.id);
  assert.equal(things.length, 45);
  for (const day of [daysFrom(-20), daysFrom(-10)]) {
    await gate.importRecords(ctx, "shopping_purchases", things.map((id) => ({
      [ids["shopping_purchases.item"]]: String(id), [ids["shopping_purchases.amount"]]: "1", [ids["shopping_purchases.bought_on"]]: day
    })));
  }

  await context.test("Running low lists everything running low, not the first 30", async () => {
    const low = (await query("list", "low")).records;
    assert.deepEqual([low.length, new Set(low.map((row) => row.item)).size, low.every((row) => row.when === "Runs out today")], [45, 45, true]);
  });

  await context.test("Add them all adds 40 a run, says to press again, and the next run adds the rest", async () => {
    assert.deepEqual((await press("list", ADD_ALL)).effects, [{ notify: "Added 40 running low to the list. Press it again for the rest." }]);
    assert.equal(await wantsCount(), 40);
    assert.deepEqual((await press("list", ADD_ALL)).effects, [{ notify: "Added 5 running low to the list." }]);
    assert.deepEqual([await wantsCount(), (await query("list", "low")).records.length], [45, 0]);
  });

  await context.test("the old list's import finds a thing already on a list of over 100", async () => {
    await gate.importRecords(ctx, "shopping_wants", Array.from({ length: 60 }, (_, index) => ({
      [ids["shopping_wants.name"]]: `Thing ${index % 45}`, [ids["shopping_wants.item"]]: String(things[index % 45]), [ids["shopping_wants.added"]]: TODAY
    })));
    const eggs = await gate.create(ctx, "shopping_items", { name: "Eggs" });
    await gate.create(ctx, "shopping_wants", { name: "Eggs", item: eggs.id, added: TODAY });
    assert.equal(await wantsCount(), 106);
    await gate.create(ctx, "list_items", { kind: "shopping", title: "eggs" });
    assert.deepEqual((await press("list", `${LIST_BRING}/do`)).effects, [{ notify: "Brought in 0 from your old list." }]);
    assert.equal(await wantsCount(), 106, "Eggs was on the list already");
  });

  await context.test("past the 100 soonest due, both the list and Pantry say more is running low than they show", async () => {
    const bot = buildAppTools({ apps: capability, directory: { findBot: async () => ({ name: "Pantry" }) }, call: options, botId: "1", chatBotId: null, userId, isBuilder: false, appSlug: "shopping", after: [], attempted: [], via: null });
    const toBuy = async () => JSON.parse((await bot.appCall.execute({ tool: "to_buy", input: {} }, {})).result.split("\n")[1]);
    const more = { item: null, amount: null, unit: "", why: "More running low", when: "More is running low than this: only the 100 soonest due are worked out. Buy some of these and the rest show." };
    assert.deepEqual([(await query("list", "more")).records, (await toBuy()).at(-1).why], [[], "On the list"], "100 or fewer: nothing more to say");
    // `count` more things, named `Other <from>` on, each bought ten days apart, the last ten days ago: each runs out today.
    const runningOut = async (from, count) => {
      const names = new Set(Array.from({ length: count }, (_, index) => `Other ${from + index}`));
      await gate.importRecords(ctx, "shopping_items", [...names].map((name) => ({ [ids["shopping_items.name"]]: name })));
      const added = [];
      for (let number = 1; number <= 3; number += 1) {
        added.push(...(await gate.read(ctx, "shopping_items", { page: { size: 100, number } })).records.filter((record) => names.has(String(record[ids["shopping_items.name"]]))).map((record) => record.id));
      }
      assert.equal(added.length, count);
      for (const day of [daysFrom(-20), daysFrom(-10)]) {
        await gate.importRecords(ctx, "shopping_purchases", added.map((id) => ({
          [ids["shopping_purchases.item"]]: String(id), [ids["shopping_purchases.amount"]]: "1", [ids["shopping_purchases.bought_on"]]: day
        })));
      }
    };
    // 56 running out today beside the 45 on the list, which take none of the 100 the query works out: all 56 show.
    await runningOut(0, 56);
    const low = (await query("list", "low")).records;
    assert.deepEqual([low.length, low.every((row) => row.item.startsWith("Other ")), (await query("list", "more")).records], [56, true, []]);
    // 45 more: 101 due and not on the list, one past what the query works out.
    await runningOut(56, 45);
    assert.deepEqual((await query("list", "more")).records, [{ text: more.when }]);
    assert.deepEqual((await toBuy()).at(-1), more);
  });

  await context.test("things long stopped, among the soonest due, never hide what's running low behind them", async () => {
    const before = (await query("list", "low")).records;
    // The 100 soonest due of the 101 others above, each running out today; the 45 on the list are never among them.
    assert.deepEqual([before.length, before.every((row) => row.item.startsWith("Other ") && row.when === "Runs out today")], [100, true]);
    // 150 things bought twice a week apart, over a year ago: each taken as stopped, and due long before the rest.
    await gate.importRecords(ctx, "shopping_items", Array.from({ length: 150 }, (_, index) => ({ [ids["shopping_items.name"]]: `Stopped ${index}` })));
    const stopped = [];
    for (let number = 1; number <= 3; number += 1) {
      stopped.push(...(await gate.read(ctx, "shopping_items", { page: { size: 100, number } })).records.filter((record) => String(record[ids["shopping_items.name"]]).startsWith("Stopped ")).map((record) => record.id));
    }
    assert.equal(stopped.length, 150);
    for (const day of [daysFrom(-400), daysFrom(-393)]) {
      await gate.importRecords(ctx, "shopping_purchases", stopped.map((id) => ({
        [ids["shopping_purchases.item"]]: String(id), [ids["shopping_purchases.amount"]]: "1", [ids["shopping_purchases.bought_on"]]: day
      })));
    }
    assert.deepEqual((await query("list", "low")).records, before);
    assert.deepEqual((await query("list", "more")).records, [{ text: "More is running low than this: only the 100 soonest due are worked out. Buy some of these and the rest show." }]);
  });
});
