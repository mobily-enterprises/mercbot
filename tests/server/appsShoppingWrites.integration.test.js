import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { CATALOG } from "../../packages/apps/src/server/tableCatalog.js";
import { expandApp } from "../../packages/apps/src/shared/library.js";

// What Shopping's buttons write (D-166, D-171), read back from the test database, where the scripts' own tests see only
// what they answer: Add them all's wants, a typed line's usual amount, a tick's shop and its one purchase, an untick's
// one purchase put away, the old list a dozen a press, and Opened on a thing already open. Its scripts' today() is the
// home's day, and this home has no time zone, so UTC's: the purchases are dated from today. The subtests press in turn on
// one installed home, as a person would; each reads back only the things it pressed on, so one that breaks fails alone.

const TODAY = new Date().toISOString().slice(0, 10);
const daysFrom = (days) => new Date(Date.parse(`${TODAY}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
// A part's place as the runtime presses it ("content/4/content/1"), inside another part too (the supporting pane, a row).
const pathIn = (nodes, found, at) => {
  for (const [index, node] of (nodes || []).entries()) {
    if (found(node)) return `${at}/${index}`;
    const inner = node.type === "dialog" ? null : pathIn(node.content, found, `${at}/${index}/content`);
    if (inner) return inner;
  }
  return null;
};
const template = __testables.TEMPLATES.find((entry) => entry.key === "shopping_list");
const running = expandApp(template.definition, [...CATALOG.values()]).screens;
const placeOf = (screen, found) => pathIn(running[screen].content, found, "content");
const ADD = placeOf("list", (part) => part.type === "input");
const WANTS = placeOf("list", (part) => part.rows === "=data.wants");
const GOT = placeOf("list", (part) => part.rows === "=data.got");
const BRING = placeOf("list", (part) => part.label === "Bring in your old list");
const WHERE = placeOf("list", (part) => part.key === "where");
const ADD_ALL = placeOf("list", (part) => part.label === "Add them all");
const THINGS = placeOf("kitchen", (part) => part.rows === "=data.things");

test("Shopping's buttons write what they say", async (context) => {
  // Today stands still at noon of TODAY, the day the purchases are dated from, which the scripts' today() is too.
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse(`${TODAY}T12:00:00Z`) });
  const home = await appsHome(context, { slug: "apps-shopping-writes" });
  const { apps: capability, userId, options, ctx: ctxOf } = home;
  const { gate, apps, runtime, registry } = capability;
  const ctx = ctxOf({ type: "person", id: String(userId), name: "Pat" });
  const installed = await capability.installTemplate(ctx, "shopping_list", {});
  assert.deepEqual(installed.errors, []);
  await apps.publish(ctx.actor, installed.app.slug, {}, options);
  const slug = installed.app.slug;
  const make = (table, values) => gate.create(ctx, table, values);
  const carton = await make("shopping_units", { name: "carton" });
  const bag = await make("shopping_units", { name: "bag" });
  const coles = await make("shopping_shops", { name: "Coles", position: 1 });
  const aldi = await make("shopping_shops", { name: "Aldi", position: 2 });
  const milk = await make("shopping_items", { name: "Milk", unit: carton.id, usual_amount: 2, section: "Dairy" });
  const coffee = await make("shopping_items", { name: "Coffee", unit: bag.id, section: "Pantry" });
  const bananas = await make("shopping_items", { name: "Bananas", section: "Fruit and veg" });
  const batteries = await make("shopping_items", { name: "Batteries", section: "Household" });
  for (const [of, shop] of [[milk, coles], [milk, aldi], [batteries, coles]]) await make("shopping_item_shops", { item: of.id, shop: shop.id, preference: 1 });
  // Coffee: a bag every 14 days, the last 14 days ago, so it runs out today. Bananas: a bunch a week, the last 6 days ago.
  for (const [of, days] of [[coffee, -28], [coffee, -14], [bananas, -20], [bananas, -13], [bananas, -6]]) await make("shopping_purchases", { item: of.id, amount: 1, bought_on: daysFrom(days) });
  const press = (screen, path, extra = {}) => runtime.action(ctx, { slug, version: "live", screen, path, ...extra });
  const query = (screen, name, extra = {}) => runtime.query(ctx, { slug, version: "live", screen, query: name, ...extra });
  const ids = Object.fromEntries((await registry.loadTables(options)).flatMap((table) => table.fields.map((field) => [`${table.key}.${field.key}`, field.id])));
  const field = (record, key) => record[ids[key]] ?? null;
  const wants = async () => (await gate.read(ctx, "shopping_wants", { where: null, page: { size: 100 } })).records
    .filter((record) => field(record, "shopping_wants.done") !== true && field(record, "shopping_wants.removed") !== true)
    .map((record) => ["name", "amount", "unit", "section", "added"].map((key) => field(record, `shopping_wants.${key}`)));
  const wantOf = async (name) => (await query("list", "wants")).records.find((row) => row.name === name);
  const purchases = async (of) => (await gate.read(ctx, "shopping_purchases", { page: { size: 100 } })).records
    .filter((record) => field(record, "shopping_purchases.item")?.id === of.id)
    .map((record) => [field(record, "shopping_purchases.shop")?.id ?? null, field(record, "shopping_purchases.amount"), field(record, "shopping_purchases.bought_on")]);

  await context.test("Add them all puts each thing running low on the list with as many as were last bought, its unit and its section", async () => {
    assert.deepEqual((await press("list", `${ADD_ALL}/do`)).effects, [{ notify: "Added 2 running low to the list." }]);
    assert.deepEqual(await wants(), [["Coffee", 1, "bag", "Pantry", TODAY], ["Bananas", 1, null, "Fruit and veg", TODAY]]);
  });

  await context.test("a thing typed without how many goes on the list with as many as it's usually bought", async () => {
    assert.deepEqual((await press("list", `${ADD}/onEnter`, { typed: "milk" })).effects, [{ notify: "Added Milk (2 cartons)." }]);
    assert.deepEqual((await wants()).at(-1), ["Milk", 2, "carton", "Dairy", TODAY]);
  });

  // A tick with no shop picked asks Which shop?, whose Save with none chosen keeps it at the thing's usual shop (D-308).
  const saveWhere = (id) => press("list", `${WHERE}/content/2/do`, { state: { picked: id, where: "" } });
  await context.test("a thing sold at two shops as first choice, ticked with no shop picked, is kept at the first of them in the home's order", async () => {
    const want = await wantOf("Milk");
    assert.deepEqual((await press("list", `${WANTS}/leading/checkbox/do`, { row: want, state: { shop: "" } })).effects, [{ set: { state: "picked", value: want.id } }, { openDialog: "where" }]);
    assert.deepEqual((await saveWhere(want.id)).effects, [{ notify: "Got Milk." }, { closeDialog: "where" }]);
    assert.deepEqual(await purchases(milk), [[coles.id, 2, TODAY]]);
  });

  await context.test("a thing ticked again once got is not bought a second time", async () => {
    const [got] = (await query("list", "got")).records;
    assert.equal(got.name, "Milk");
    assert.deepEqual((await saveWhere(got.id)).effects, [{ closeDialog: "where" }]);
    assert.deepEqual(await purchases(milk), [[coles.id, 2, TODAY]]);
  });

  await context.test("unticking a thing twice puts away one purchase, keeping its other one that day", async () => {
    await press("list", `${ADD}/onEnter`, { typed: "batteries" });
    const want = await wantOf("Batteries");
    assert.deepEqual((await saveWhere(want.id)).effects, [{ notify: "Got Batteries." }, { closeDialog: "where" }]);
    // Batteries bought at Aldi today too, apart from the list.
    await make("shopping_purchases", { item: batteries.id, shop: aldi.id, amount: 1, bought_on: TODAY });
    assert.deepEqual((await press("list", `${GOT}/leading/checkbox/undo`, { row: want.id })).effects, [{ notify: "Back on the list: Batteries." }]);
    assert.equal((await purchases(batteries)).length, 1);
    assert.deepEqual((await press("list", `${GOT}/leading/checkbox/undo`, { row: want.id })).effects, []);
    assert.equal((await purchases(batteries)).length, 1, "the second press puts nothing away");
    assert.deepEqual((await wants()).at(-1), ["Batteries", null, null, "Household", TODAY], "still on the list once");
  });

  await context.test("the old list comes in twelve a press, saying to press again, then the rest", async () => {
    await make("list_items", { kind: "shopping", title: "Eggs", quantity: 6, unit: "dozen", group: "Dairy" });
    for (let number = 1; number <= 12; number += 1) await make("list_items", { kind: "shopping", title: `Thing ${String(number).padStart(2, "0")}` });
    assert.deepEqual((await press("list", `${BRING}/do`)).effects, [{ notify: "Brought in 12 from your old list. Press it again for the rest." }]);
    assert.deepEqual((await press("list", `${BRING}/do`)).effects, [{ notify: "Brought in 1 from your old list." }]);
    assert.deepEqual((await press("list", `${BRING}/do`)).effects, [{ notify: "Your old list is in already." }]);
    const fromOldList = (await wants()).map(([name]) => name).filter((name) => name === "Eggs" || name.startsWith("Thing "));
    assert.deepEqual(fromOldList.toSorted(), ["Eggs", ...Array.from({ length: 12 }, (_, at) => `Thing ${String(at + 1).padStart(2, "0")}`)]);
  });

  await context.test("an item made from the old list takes its group as its section", async () => {
    const [eggs] = (await gate.read(ctx, "shopping_items", { where: null, page: { size: 100 } })).records.filter((record) => field(record, "shopping_items.name") === "Eggs");
    assert.equal(field(eggs, "shopping_items.section"), "Dairy");
  });

  await context.test("a thing brought in from the old list keeps its amount and its unit", async () => {
    assert.deepEqual((await wants()).find(([name]) => name === "Eggs"), ["Eggs", 6, "dozen", "Dairy", TODAY]);
  });

  await context.test("Opened on a thing already open keeps the day it was opened", async () => {
    const yoghurt = await make("shopping_items", { name: "Yoghurt", section: "Dairy", open_days: 5 });
    await make("shopping_purchases", { item: yoghurt.id, amount: 1, bought_on: daysFrom(-5), opened_on: daysFrom(-3) });
    const thing = (await query("kitchen", "things")).records.find((row) => row.item === "Yoghurt");
    assert.deepEqual([thing.detail, thing.life], ["opened 3d ago", "2 days left"]);
    assert.deepEqual((await press("kitchen", `${THINGS}/trailing/button/do`, { row: thing })).effects, [{ notify: "Yoghurt opened" }]);
    const after = (await query("kitchen", "things")).records.find((row) => row.item === "Yoghurt");
    assert.deepEqual([after.detail, after.life], ["opened 3d ago", "2 days left"]);
  });
});
