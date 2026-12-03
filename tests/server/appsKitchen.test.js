import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";
import { CATALOG } from "../../packages/apps/src/server/tableCatalog.js";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { expandApp } from "../../packages/apps/src/shared/library.js";

// Shopping's Kitchen (D-171): what was bought and isn't used up, each thing's life worked out by its script from the
// home's day, Opened and Used up each with Undo, the reddest few to use first, its items' three settings, and the
// upgrade that keeps old purchases out of it. The scripts' own tests run here in the sandbox, as saving runs them.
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

test("the kitchen's life: opened, opens at once, unopened, no limit, no open days, its last day, past it, the soonest first, and one item's", async (context) => {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const { runTests } = createScriptChecks({ pool, ready: null });
  const kitchen = scriptOf("kitchen");
  assert.ok(kitchen, "Shopping has a kitchen script");
  const results = await runTests(kitchen, tables);
  assert.deepEqual(results.filter((result) => !result.passed), []);
  assert.deepEqual(results.map((result) => result.name.split(":")[0]), [
    "opened", "opens at once", "unopened", "no limit", "no open days", "its last day", "past it", "the kitchen", "use first", "one item's things", "an empty kitchen", "a kitchen that isn't too full has no more",
    "the Kitchen screen's three lists from one run"
  ]);
});

test("Opened and Used up, and their Undos, each pass their own tests", async (context) => {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const { runTests } = createScriptChecks({ pool, ready: null });
  for (const key of ["opened", "not_opened", "used_up", "put_in_kitchen"]) {
    const results = await runTests(scriptOf(key), tables);
    assert.deepEqual([key, results.filter((result) => !result.passed)], [key, []]);
  }
});

test("Pantry's kitchen() is the Kitchen's own script, a tool that only reads", () => {
  const { settings } = scriptOf("kitchen");
  assert.deepEqual(Object.keys(settings.tool.input), []);
  assert.equal(settings.tool.writes, undefined);
  assert.match(shopping().definition.brief, /kitchen says what's in the kitchen, open or not, and how long each thing has left: when someone asks what to cook, eat or use, suggest what's going off first/u);
});

test("the Kitchen is a main screen: its things by Open and Unopened with their life, Opened and Used up with Undo, and Use first beside it on a wide window", () => {
  const { navigation, screens } = shopping().definition;
  assert.deepEqual(navigation.items.filter((entry) => !entry.settings).map((entry) => [entry.screen, entry.label, entry.icon]), [["list", "List", "check"], ["run", "Shop run", "cart"], ["kitchen", "Kitchen", "kitchen"]]);
  const kitchen = screens.kitchen;
  const [things] = kitchen.content;
  const run = (script) => [{ runScript: { script, input: { id: "=row.id" } } }];
  // Its colour follows its days left, as its words do; its arc the share of its life left (D-171 amended).
  const life = { used: "=row.used", days: "=row.left", label: "=row.life" };
  assert.deepEqual([things.rows, things.title, things.life, things.groupBy], ["=data.things", "=row.item", life, "=row.state"]);
  // Its actions wear icons of their own, never the List's tick; their Undo snackbars say what happened, with the item.
  assert.deepEqual(things.trailing.button, { label: "Open", icon: "unlock", showIf: '=row.state == "Unopened"', do: [...run("opened"), { notify: '=row.item + " opened"' }], undo: run("not_opened") });
  assert.deepEqual(things.swipe, { label: "Used up", icon: "done", do: [...run("used_up"), { notify: '=row.item + " marked used up"' }], undo: run("put_in_kitchen") });
  // A row opens its item, where its kitchen settings are.
  assert.deepEqual(things.onOpen, [{ go: { screen: "item", params: { id: "=row.item_id" } } }]);
  assert.equal(things.empty, "Nothing in the kitchen yet: tick things off your list as you buy them and they show up here.");
  const pane = kitchen.content.find((part) => part.type === "supporting");
  assert.equal(pane.label, "Use first");
  // It repeats some of the list, so it shows only beside it (no "narrow"); the List's own pane goes below.
  assert.equal(pane.narrow, undefined);
  assert.equal(screens.list.content.find((part) => part.type === "supporting").narrow, "below");
  assert.deepEqual(pane.content.find((part) => part.type === "list").rows, "=data.first");
  assert.deepEqual(pane.content.find((part) => part.type === "list").life, life);
  // Its three lists come from one run of its script, which the screen picks them from by name.
  assert.deepEqual(kitchen.data, { kitchen: { script: "kitchen", input: { only: "screen" } }, things: { of: "kitchen", pick: "things" }, first: { of: "kitchen", pick: "first" }, more: { of: "kitchen", pick: "more" } });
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
  assert.deepEqual(item.data.kitchen, { script: "kitchen", input: { only: "things", item: "=params.id" } });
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
  assert.deepEqual(fields.slice(-3), ["Keeps once open", "Keeps unopened", "Open once bought"]);
  const edit = item.content.find((part) => part.key === "edit_shopping_items_record").content[0];
  assert.deepEqual(edit.fields.slice(-3), [
    { field: "open_days", label: "Keeps once open", hint: "How long it's good for once it's opened", suffix: "days" },
    { field: "closed_days", label: "Keeps unopened", hint: "Leave it empty if it keeps, like long-life milk", suffix: "days" },
    { field: "opens_at_once", label: "Open once bought", hint: "Like fruit: its open life starts the day it's bought" }
  ]);
});

test("the update takes what was bought before the Kitchen as used up, so it doesn't fill the kitchen", () => {
  assert.deepEqual(shopping().upgrades, [{
    id: "kitchen-old-purchases",
    note: "What was bought before the Kitchen came is taken as used up, so old purchases don't fill the kitchen.",
    steps: [{ fill: { table: "shopping_purchases", field: "used_up", value: true } }]
  }]);
  const fields = (key) => CATALOG.get(key).fields.map((field) => `${field.key}:${field.type}`);
  assert.deepEqual(fields("shopping_purchases").slice(-2), ["opened_on:date", "used_up:yesno"]);
  assert.deepEqual(fields("shopping_items").slice(-3), ["open_days:number", "closed_days:number", "opens_at_once:yesno"]);
});
