import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";
import { CATALOG } from "../../packages/apps/src/server/tableCatalog.js";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { expandApp } from "../../packages/apps/src/shared/library.js";

// Shopping's Kitchen (D-171): what was bought and isn't used up, each thing's life worked out by its script from the
// home's day, Opened and Used up each with Undo, the reddest few to use first, its items' three settings, and the
// upgrade that keeps old purchases out of it. The scripts' own tests run in the sandbox in appsTemplateScripts.test.js, as
// saving runs them; here, that the kitchen's cover each case of a thing's life. What pressing Opened, Used up and their
// Undos does, the upgrade's run, the item page's kitchen and the one run of the kitchen script a screen makes are proved
// by pressing and reading them in appsKitchen.integration.test.js; here, what that file doesn't drive: the screens'
// words, icons and layout, and the sample.
const shopping = () => __testables.TEMPLATES.find((template) => template.key === "shopping_list");
const scriptOf = (key) => shopping().scripts.find((script) => script.key === key);
const partsIn = (nodes) => (nodes || []).flatMap((node) => [node, ...partsIn(node.type === "dialog" ? [] : node.content)]);
// The shared tables as a home has them: fields by key, links to the tables they name.
const tables = ["shopping_units", "shopping_items", "shopping_purchases", "shopping_shops"].map((key) => {
  const entry = CATALOG.get(key);
  return {
    id: `t_${key}`,
    key,
    label: entry.label,
    obsolete: false,
    fields: entry.fields.map((field) => ({ id: `f_${key}_${field.key}`, key: field.key, label: field.label, type: field.type, options: { required: field.required, target: field.target && `t_${field.target}` }, obsolete: false }))
  };
});

test("the kitchen's own tests cover each case of a thing's life, the soonest first, one item's, and the screen's lists", () => {
  assert.deepEqual(scriptOf("kitchen").tests.map((entry) => entry.name.split(":")[0]), [
    "opened", "opens at once", "unopened", "no limit", "no open days", "its last day", "past it", "the kitchen", "one item's things", "an empty kitchen",
    "the Kitchen screen's three lists from one run"
  ]);
});

test("Pantry's kitchen() is the Kitchen's own script, a tool that only reads", () => {
  const { settings } = scriptOf("kitchen");
  assert.deepEqual(Object.keys(settings.tool.input), []);
  assert.equal(settings.tool.writes, undefined);
  assert.match(shopping().definition.brief, /kitchen says what's in the kitchen, open or not, and how long each thing has left: when someone asks what to cook, eat or use, suggest what's going off first/u);
});

// The Kitchen as a home's use improved it (D-308): a thing used up is ticked off as on the List, so its row leads with the
// tick and says its life in words; its ring is in Use first and on its item's page.
test("the Kitchen is a main screen: its things by Open and Unopened, Used up ticked, Opened and Binned with icons of their own, and Use first, Binned and Used up lately beside it", () => {
  const { navigation, screens } = shopping().definition;
  assert.deepEqual(navigation.items.filter((entry) => !entry.settings).map((entry) => [entry.screen, entry.label, entry.icon]), [["list", "List", "check"], ["run", "Shop run", "cart"], ["kitchen", "Kitchen", "kitchen"]]);
  const kitchen = screens.kitchen;
  const [things] = kitchen.content;
  const life = { used: "=row.used", days: "=row.left", label: "=row.life" };
  assert.deepEqual([things.rows, things.title, things.supporting, things.groupBy], ["=data.things", "=row.item", '=row.life + " · " + row.detail', "=row.state"]);
  const { checkbox } = things.leading;
  assert.deepEqual([checkbox.do, checkbox.undo], [[{ runScript: { script: "used_up", input: { id: "=row.id" } } }], [{ runScript: { script: "put_in_kitchen", input: { id: "=row.id" } } }]]);
  // Opened only on what's unopened; Binned a swipe, with the bin (D-308), each with Undo.
  const { do: _open, undo: _close, ...open } = things.trailing.button;
  assert.deepEqual(open, { label: "Opened", icon: "unlock", showIf: '=row.state != "Open"' });
  const { do: _bin, undo: _keep, ...binned } = things.swipe;
  assert.deepEqual([binned, things.swipe.undo], [{ label: "Binned", icon: "delete" }, [{ runScript: { script: "put_in_kitchen", input: { id: "=row.id" } } }]]);
  // A row opens its item, where its kitchen settings are.
  assert.deepEqual(things.onOpen, [{ go: { screen: "item", params: { id: "=row.item_id" } } }]);
  assert.equal(things.empty, "Nothing in the kitchen yet: tick things off your list as you buy them and they show up here.");
  const pane = kitchen.content.find((part) => part.type === "supporting");
  assert.deepEqual([pane.label, pane.narrow], ["Use first", "below"]);
  assert.equal(screens.list.content.find((part) => part.type === "supporting").narrow, "below");
  assert.deepEqual(pane.content.find((part) => part.type === "list").rows, "=data.first");
  assert.deepEqual(pane.content.find((part) => part.type === "list").life, life);
  // Binned lately and Used up lately, under a bin and a plate, each thing with Put back (and its Undo).
  const headings = pane.content.filter((part) => part.type === "text" && part.icon).map((part) => [part.value, part.icon]);
  assert.deepEqual(headings, [["Use first", "alert"], ["Binned lately", "delete"], ["Used up lately", "dinnerDining"]]);
  for (const [rows, undone] of [["=data.binned", "binned"], ["=data.used", "used_up"]]) {
    const { button } = pane.content.find((part) => part.rows === rows).trailing;
    assert.deepEqual([button.label, button.do, button.undo], ["Put back", [{ runScript: { script: "put_in_kitchen", input: { id: "=row.id" } } }], [{ runScript: { script: undone, input: { id: "=row.id" } } }]], rows);
  }
});

test("past what the Kitchen reads, its list and Use first each say so, in the words the script uses", () => {
  const kitchen = shopping().definition.screens.kitchen;
  const MORE = "More is in the kitchen than this: shown are the 100 longest there and the 100 opened and the 100 bought most lately. Mark what's used up and the rest show.";
  const notices = (parts) => parts.filter((part) => part.type === "text" && part.showIf === "=size(data.more) > 0").map((part) => part.value);
  assert.deepEqual(notices(kitchen.content), [MORE]);
  assert.deepEqual(notices(kitchen.content.find((part) => part.type === "supporting").content), [MORE]);
  assert.ok(scriptOf("kitchen").code.includes(`const MORE = "${MORE}";`));
});

test("an item's page shows what of it is in the kitchen, with its ring and words", () => {
  // The page is a record piece (D-177), read as the parts it stands for.
  const item = expandApp(shopping().definition, [...CATALOG.values()]).screens.item;
  const title = item.content.findIndex((part) => part.type === "text" && part.value === "In the kitchen");
  assert.deepEqual(item.content[title + 1], {
    type: "list",
    rows: "=data.kitchen",
    title: "=row.state",
    supporting: "=row.detail",
    life: { used: "=row.used", days: "=row.left", label: "=row.life" },
    showIf: "=size(data.kitchen) > 0",
    empty: "None of it is in the kitchen."
  });
});

test("an item's page shows its three kitchen settings, and its Edit sets them with hints and days", () => {
  // The page is a record piece (D-177), read as the parts it stands for.
  const item = expandApp(shopping().definition, [...CATALOG.values()]).screens.item;
  const fields = partsIn(item.content).filter((part) => part.type === "field").map((part) => part.label);
  assert.deepEqual(fields.slice(-4), ["Keeps once open", "Keeps unopened", "Open once bought", "Any shop"]);
  const edit = item.content.find((part) => part.key === "edit_shopping_items_record").content[0];
  assert.deepEqual(edit.fields.slice(-3), [
    { field: "open_days", label: "Keeps once open", hint: "How long it's good for once it's opened", suffix: "days" },
    { field: "closed_days", label: "Keeps unopened", hint: "Leave it empty if it keeps, like long-life milk", suffix: "days" },
    { field: "opens_at_once", label: "Open once bought", hint: "Like fruit: its open life starts the day it's bought" }
  ]);
});

test("the update's note tells people that what was bought before the Kitchen is taken as used up", () => {
  assert.deepEqual(shopping().upgrades.map(({ id, note }) => ({ id, note })), [{
    id: "kitchen-old-purchases",
    note: "What was bought before the Kitchen came is taken as used up, so old purchases don't fill the kitchen."
  }]);
});

test("the sample's kitchen holds each thing's last purchase, its earlier ones used up, as a home's is after the update", () => {
  // Installed with its sample, the Kitchen shows the milk bought last, never four cartons of it bought weeks apart.
  const inKitchen = shopping().sample.shopping_purchases
    .filter((purchase) => purchase.used_up !== true)
    .map((purchase) => `${purchase.item.name} ${purchase.bought_on}`);
  assert.deepEqual(inKitchen, ["Milk 2026-11-23", "Coffee beans 2026-11-15", "Bananas 2026-11-24", "Eggs 2026-11-17", "Toilet paper 2026-11-20"]);
});

// The sample's items keep for as long as they do in a kitchen (2026-12-12), so the Kitchen shows its rings and Use first
// at install: Milk and Yoghurt with both lives, Bananas open from the day they're bought, Bread once open.
test("the sample's Milk, Yoghurt, Bananas and Bread have their shelf lives, the rest none", () => {
  const lives = shopping().sample.shopping_items
    .filter((item) => item.open_days || item.closed_days || item.opens_at_once)
    .map(({ name, open_days, closed_days, opens_at_once }) => ({ name, open_days, closed_days, opens_at_once }));
  assert.deepEqual(lives, [
    { name: "Milk", open_days: 5, closed_days: 10, opens_at_once: undefined },
    { name: "Yoghurt", open_days: 3, closed_days: 14, opens_at_once: undefined },
    { name: "Bread", open_days: 4, closed_days: undefined, opens_at_once: undefined },
    { name: "Bananas", open_days: 7, closed_days: undefined, opens_at_once: true }
  ]);
});

test("installed with its sample, the Kitchen rings Bananas and Milk, and Bananas is to use first", async (context) => {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const { runTests } = createScriptChecks({ pool, ready: null });
  // The sample's records as the script checks number them, its links named by the sample turned into those ids; on its
  // own day, as an install moves its dates on with it (sampleDays.js).
  const { sample, sampleDay } = shopping();
  const idOf = (link) => String(sample[link.sample].findIndex((row) => Object.entries(link).every(([key, value]) => key === "sample" || row[key] === value)) + 1);
  const linked = (row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value && typeof value === "object" && value.sample ? idOf(value) : value]));
  const records = Object.fromEntries(["shopping_units", "shopping_shops", "shopping_items", "shopping_purchases"].map((table) => [table, sample[table].map(linked)]));
  const bananas = { id: "9", item: "Bananas", item_id: "5", state: "Open", used: 0.571, left: 3, life: "3 days left", detail: "bought 4d ago" };
  const keeps = (id, item, itemId, days) => ({ id, item, item_id: itemId, state: "Unopened", used: null, left: null, life: "Keeps unopened", detail: `bought ${days}d ago` });
  const expect = {
    things: [
      bananas,
      { id: "4", item: "Milk", item_id: "1", state: "Unopened", used: 0.5, left: 5, life: "5 days left", detail: "bought 5d ago" },
      keeps("6", "Coffee beans", "7", 13),
      keeps("11", "Eggs", "2", 11),
      keeps("13", "Toilet paper", "10", 8)
    ],
    first: [bananas],
    more: []
  };
  const [result] = await runTests({ ...scriptOf("kitchen"), tests: [{ name: "the sample", input: { only: "screen" }, today: sampleDay, records, expect }] }, tables);
  assert.deepEqual(result, { name: "the sample", passed: true });
});

// An item's page reads its own things as the Kitchen reads them all: past its 100 longest in the kitchen, the 100 opened
// and the 100 bought most lately too, so the milk bought today shows on Milk's page however much older milk is there.
test("an item's page shows its thing bought today past its 100 longest in the kitchen", async (context) => {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const { runTests } = createScriptChecks({ pool, ready: null });
  const records = {
    shopping_items: [{ name: "Long-life milk", section: "Pantry", open_days: 4 }],
    shopping_purchases: [
      ...Array.from({ length: 100 }, (_, index) => ({ item: "1", amount: 1, bought_on: `2026-08-${String((index % 28) + 1).padStart(2, "0")}`, used_up: false })),
      { item: "1", amount: 1, bought_on: "2026-11-30", used_up: false }
    ]
  };
  const [result] = await runTests({ ...scriptOf("kitchen"), tests: [{ name: "Milk's page", input: { only: "things", item: "1" }, today: "2026-11-30", records }] }, tables);
  const shown = result.got;
  assert.equal(shown.length, 101);
  assert.deepEqual(shown.find((row) => row.id === "101"), { id: "101", item: "Long-life milk", item_id: "1", state: "Unopened", used: null, left: null, life: "Keeps unopened", detail: "bought today" });
});
