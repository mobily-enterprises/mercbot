import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { toIds } from "../../packages/apps/src/shared/definitions.js";
import { removeFieldFromApp } from "../../packages/apps/src/shared/removal.js";
import { appGuide } from "../../packages/apps/src/shared/appGuide.js";
import { checkboxUndo } from "../../packages/apps/src/shared/listParts.js";
import { field } from "../support/appFields.mjs";

// Lists with headings, swipe and Undo, quick add, and an app's Settings (D-165): what the save check accepts and refuses,
// and how the new settings keep their fields by id.
const tables = [
  {
    id: "t_items",
    key: "items",
    label: "Items",
    obsolete: false,
    fields: [field("f_name", "name", "text", { required: true }), field("f_aisle", "aisle", "text"), field("f_done", "done", "yesno"), field("f_qty", "qty", "number"), field("f_price", "price", "money")]
  }
];

const app = () => ({
  home: "list",
  navigation: { items: [{ screen: "list", label: "List", icon: "check" }, { screen: "shops", label: "Shops", icon: "star", settings: true }] },
  screens: {
    list: {
      data: { wants: { from: "items", where: "=done == false", sort: "aisle" }, known: { from: "items" }, byAisle: { from: "items", groupBy: "aisle" } },
      content: [
        { type: "input", label: "Add an item", icon: "add", onEnter: [{ create: { table: "items", values: { name: "=input.value" } } }], suggest: "=data.known" },
        {
          type: "table",
          rows: "=data.wants",
          // A table compares figures (D-173): what each costs and how many.
          columns: [{ label: "Item", value: "=row.name" }, { label: "How many", value: "=row.qty" }, { label: "Price", value: "=row.price" }],
          groupBy: "=row.aisle",
          empty: "Nothing to buy.",
          swipe: { label: "Remove", icon: "close", do: [{ update: { record: "=row", set: { done: true } } }], undo: [{ update: { record: "=row", set: { done: false } } }] }
        }
      ]
    },
    shops: { content: [{ type: "text", value: "Shops" }] }
  }
});
const messages = (definition, options) => checkApp(definition, tables, options).map((error) => `${error.path}: ${error.message}`);

test("a list with headings, a swipe with Undo, a quick-add box and a Settings item pass the save check", () => {
  assert.deepEqual(messages(app()), []);
});

// A screen shows any app icon (D-307): a bin for binning, a plate for eating, as a tile can wear them.
test("a swipe and a navigation item may show app icons, such as a bin and a plate", () => {
  const binned = app();
  binned.screens.list.content[1].swipe.icon = "delete";
  binned.navigation.items[0].icon = "dinnerDining";
  assert.deepEqual(messages(binned), []);
});

test("a list's headings are a formula of its row", () => {
  const broken = app();
  broken.screens.list.content[1].groupBy = "aisle";
  const unknown = app();
  unknown.screens.list.content[1].groupBy = "=row.shelf";
  assert.deepEqual(messages(broken), ['screens.list.content[1].groupBy: is a formula of the row giving its heading, such as "=row.aisle".']);
  assert.deepEqual(messages(unknown), ['screens.list.content[1].groupBy: items has no field "shelf".']);
});

test("a swipe has a label, steps on the row, an optional icon and only those settings", () => {
  const broken = app();
  broken.screens.list.content[1].swipe = { label: "=row.name", icon: "bin", do: [], undo: [{ update: { record: "=row", set: { gone: true } } }], colour: "red" };
  assert.deepEqual(messages(broken), [
    'screens.list.content[1].swipe.undo[0].update.set.gone: items has no field "gone". Did you mean "done"?',
    "screens.list.content[1].swipe.colour: swipe has only label, icon, do and undo.",
    'screens.list.content[1].swipe.label: is the action\'s name in plain words, 1 to 40 characters, such as "Remove".',
    "screens.list.content[1].swipe.icon: must be an icon the app-building guide names: a part icon (such as add, edit or done) or an app icon (such as delete, dinnerDining or kitchen).",
    "screens.list.content[1].swipe.do: needs at least one step, run on the swiped row."
  ]);
  const shapeless = app();
  shapeless.screens.list.content[1].swipe = [{ update: { record: "=row", set: { done: true } } }];
  assert.deepEqual(messages(shapeless), [
    'screens.list.content[1].swipe: is { "label": "Remove", "do": [steps], "undo": [steps] }: what a left swipe on a row does, and how Undo puts it back.'
  ]);
});

test("a quick-add box's Enter adds what was typed, and input.value is only there", () => {
  const unused = app();
  unused.screens.list.content[0].onEnter = [{ create: { table: "items", values: { name: '="Milk"' } } }];
  assert.deepEqual(messages(unused), [
    'screens.list.content[0].onEnter: is the steps that add what was typed, using "=input.value", e.g. [{ "create": { "table": "items", "values": { "name": "=input.value" } } }].'
  ]);
  const elsewhere = app();
  elsewhere.screens.list.content.push({ type: "text", value: "=input.value" });
  assert.deepEqual(messages(elsewhere), ["screens.list.content[2].value: Unknown variable: input"]);
});

test("a quick-add box suggests from a list query of the screen, and only with onEnter", () => {
  const totals = app();
  totals.screens.list.content[0].suggest = "=data.byAisle";
  assert.deepEqual(messages(totals), [
    "screens.list.content[0].suggest: is \"=data.<list>\", a list query of this screen whose records' titles are offered as the person types."
  ]);
  const plain = app();
  plain.screens.list.state = { q: { type: "string", default: "" } };
  plain.screens.list.content[0] = { type: "input", bind: "state.q", label: "Find", suggest: "=data.known" };
  assert.deepEqual(messages(plain), ["screens.list.content[0].suggest: suggests only in a quick-add box: give the input onEnter steps too."]);
  const unbound = app();
  delete unbound.screens.list.content[0].onEnter;
  delete unbound.screens.list.content[0].suggest;
  assert.deepEqual(messages(unbound), ["screens.list.content[0].bind: must be state.<name> of a declared state value."]);
});

test("a navigation item's settings mark is true or false", () => {
  const broken = app();
  broken.navigation.items[1].settings = "yes";
  assert.deepEqual(messages(broken), ["navigation.items[1].settings: is true to list this screen on the app's Settings page, apart from its everyday screens."]);
});

test("a view's list may have headings, but no swipe or quick add", () => {
  const view = app();
  delete view.navigation;
  assert.deepEqual(messages(view, { readOnly: true }), [
    'screens.list.content[0].onEnter: "onEnter" isn\'t a setting of input.',
    'screens.list.content[0].suggest: "suggest" isn\'t a setting of input.',
    "screens.list.content[0].bind: must be state.<name> of a declared state value.",
    'screens.list.content[1].swipe: "swipe" isn\'t a setting of table.'
  ]);
});

test("a public screen's quick add can't add records", () => {
  const visible = app();
  visible.public = { home: "list", tables: { items: { can: ["list", "get", "create", "update"], read: ["name", "aisle", "done"], write: ["name", "done"] } } };
  visible.screens.list.public = true;
  const refused = messages(visible).filter((message) => message.includes("onEnter") || message.includes("swipe"));
  assert.deepEqual(refused, [
    "screens.list.content[0].onEnter[0]: on a public screen, only a create form's button can add a record.",
    'screens.list.content[0].onEnter[0].create.values: on a public screen, a form adds exactly what it shows: "=form.values".',
    "screens.list.content[1].swipe.do[0]: on a public screen, only an edit form's button can change its record.",
    'screens.list.content[1].swipe.do[0].update.set: on a public screen, a form saves exactly what it shows: "=form.values".',
    "screens.list.content[1].swipe.undo[0]: on a public screen, only an edit form's button can change its record.",
    'screens.list.content[1].swipe.undo[0].update.set: on a public screen, a form saves exactly what it shows: "=form.values".'
  ]);
});

test("headings, swipe steps and quick-add steps are stored by field ids", () => {
  const { definition, errors } = toIds(app(), tables);
  assert.deepEqual(errors, []);
  const [input, list] = definition.screens.list.content;
  assert.deepEqual(input.onEnter, [{ create: { table: "t_items", values: { f_name: "=input.value" } } }]);
  assert.equal(list.groupBy, "=row.f_aisle");
  assert.deepEqual(list.swipe.do, [{ update: { record: "=row", set: { f_done: true } } }]);
  assert.deepEqual(list.swipe.undo, [{ update: { record: "=row", set: { f_done: false } } }]);
});

test("removing the field a list's headings use drops the headings and keeps the list", () => {
  const { definition } = toIds(app(), tables);
  const { definition: after, changes } = removeFieldFromApp(definition, "f_aisle");
  const list = after.screens.list.content[1];
  assert.equal(list.groupBy, undefined);
  assert.deepEqual(list.columns, [{ label: "Item", value: "=row.f_name" }, { label: "How many", value: "=row.f_qty" }, { label: "Price", value: "=row.f_price" }]);
  assert.deepEqual(changes.filter((change) => change.kind === "headings"), [{ screen: "list", kind: "headings", label: "table at content/1" }]);
});

test("removing the field a swipe sets drops the swipe, and the field a quick add fills drops the box", () => {
  const { definition } = toIds(app(), tables);
  const { definition: withoutDone, changes } = removeFieldFromApp(definition, "f_done");
  assert.equal(withoutDone.screens.list.content[1].swipe, undefined);
  assert.deepEqual(changes.filter((change) => change.kind === "swipe"), [{ screen: "list", kind: "swipe", label: "table at content/1" }]);
  const { definition: withoutName } = removeFieldFromApp(definition, "f_name");
  assert.deepEqual(withoutName.screens.list.content.map((node) => node.type), ["table"]);
});

test("the app's guide tells its bot about the headings, the swipe with its Undo, the quick-add box and the Settings screens", () => {
  const lines = appGuide({ name: "Groceries", definition: app(), tables }).split("\n");
  /** The consecutive lines from `block`'s first on: the block one part contributes, in order. */
  const blockOf = (block) => lines.slice(lines.indexOf(block[0]), lines.indexOf(block[0]) + block.length);
  const navigation = ["Its navigation (a bottom bar on a phone, a rail wider): List (list), Shops (shops, under Settings).", ""];
  const shows = [
    "Shows:",
    "- quick-add box Add an item",
    "  - pressing Enter in it adds a record to items (name), with what was typed as input.value",
    "  - suggests the titles of =data.known as you type",
    "- list of =data.wants, columns Item, How many, Price, under headings by =row.aisle",
    "  - swiping a row left (or its Remove button) changes =row (done); its Undo changes =row (done)",
    ""
  ];
  assert.deepEqual(blockOf(navigation), navigation, "the Settings screen, under Settings");
  assert.deepEqual(blockOf(shows), shows, "the quick-add box, then the list with its headings and swipe");
});

// A script's rows (D-166) take a tap, row buttons and a swipe too, but the server can't read such a row again from a
// table: its steps hand the row's fields to a script, which works through the person's access, and a step that would
// change "the row" itself is refused at saving.
const scriptRows = (rowSteps) => ({
  home: "list",
  screens: {
    list: {
      data: { low: { script: "to_buy" } },
      // A table compares figures (D-173): a script's row's are numbers only as its formulas say.
      content: [{ type: "table", rows: "=data.low", columns: [{ label: "Item", value: "=row.item" }, { label: "Price", value: "=formatMoney(row.price)" }, { label: "Due", value: "=formatDate(row.due, \"d MMM\")" }], empty: "Nothing running low.", ...rowSteps }]
    }
  }
});
const scripts = [{ key: "to_buy", kind: "source" }, { key: "add", kind: "action" }];

test("a script's rows run a script with the row's fields on a tap, a row button and a swipe", () => {
  const run = [{ runScript: { script: "add", input: { item: "=row.item" } } }, { notify: '="Added " + row.item' }];
  assert.deepEqual(messages(scriptRows({
    onRowClick: run,
    rowActions: [{ type: "button", label: "Add", do: run }],
    swipe: { label: "Add", do: run, undo: [{ if: { when: "=row.item != \"\"", then: run } }] }
  }), { scripts }), []);
});

test("a step that would change a script's row itself is refused, saying to run a script instead", () => {
  const refusal = (kind) => `a script's row isn't a record this screen can change with "${kind}": hand its fields to a script instead, as { "runScript": { "script": "<action>", "input": { "id": "=row.id" } } }.`;
  assert.deepEqual(messages(scriptRows({
    onRowClick: [{ update: { record: "=row", set: { done: true } } }],
    rowActions: [{ type: "button", label: "Remove", confirm: "Remove it?", do: [{ markObsolete: { record: "=row" } }] }],
    swipe: { label: "Remove", do: [{ notify: "Gone" }], undo: [{ if: { when: "=true", then: [{ create: { table: "items", values: { name: "=row.item" } } }] } }] }
  }), { scripts }), [
    `screens.list.content[0].onRowClick: ${refusal("update")}`,
    `screens.list.content[0].rowActions[0].do: ${refusal("markObsolete")}`,
    `screens.list.content[0].swipe.undo: ${refusal("create")}`
  ]);
});

// A checkbox's Undo by default (D-173): its own undo steps, else setting back the one field its tick sets to true, which
// its box reads, by names or by ids; any other tick has none, a tick that also sets another field included (setting
// back only the box's field would leave the other one, say the day it was done, as the tick set it).
test("a checkbox is unticked by its undo, else by setting back the field its tick set", () => {
  const undo = [{ update: { record: "=row", set: { done: false } } }];
  assert.equal(checkboxUndo({ checked: "=row.done", do: [{ notify: "x" }], undo }), undo);
  assert.deepEqual(checkboxUndo({ checked: "=row.done", do: [{ update: { record: "=row", set: { done: true } } }, { notify: "=row.name + \" done\"" }] }), undo);
  assert.deepEqual(checkboxUndo({ checked: "=row.f_done == true", do: [{ update: { record: "=row", set: { f_done: "=true" } } }] }), [{ update: { record: "=row", set: { f_done: false } } }]);
  for (const checkbox of [
    { checked: "=row.done", do: [{ runScript: { script: "bought", input: { id: "=row.id" } } }] },
    { checked: "=row.done", do: [{ update: { record: "=row", set: { done: true } } }, { create: { table: "log", values: { text: "Done" } } }] },
    { checked: "=row.done", do: [{ update: { record: "=data.item", set: { done: true } } }] },
    { checked: "=row.done", do: [{ update: { record: "=row", set: { note: "Seen" } } }] },
    { checked: "=row.done", do: [{ update: { record: "=row", set: { done: true, done_on: "=today()" } } }] },
    { checked: "=row.left > 0.0", do: [{ update: { record: "=row", set: { left: 1.0 } } }] }
  ]) assert.equal(checkboxUndo(checkbox), null, JSON.stringify(checkbox));
});

// A totals query's rows are its groups (D-198), worked out from records: the server refuses a step that would change one
// (runtime.js apps_script_row_step), so the save check refuses it first, in the Builder's words.
test("a step that would change a totals query's row is refused at saving, saying to hand its key to a script", () => {
  const grouped = (part) => {
    const definition = app();
    definition.screens.list.content = [part];
    definition.screens.list.state = { aisle: { type: "string", default: "" } };
    return definition;
  };
  const refusal = (kind) => `a totals query's row is a group worked out from its records, not a record this screen can change with "${kind}": hand its key to a script instead, as { "runScript": { "script": "<action>", "input": { "key": "=row.key" } } }.`;
  // Putting a record away at a tap, which can't ask first, is refused for that too (screenShape.js checkPutsAway).
  const neverAsks = 'puts a record away at a tap, which can\'t ask first: use a button or ⋮ menu item with "confirm" for it, such as { "type": "button", "label": "Remove", "confirm": "Remove this item?", "do": [its steps] }.';
  const chips = { type: "chips", rows: "=data.byAisle", label: "=row.key", selected: "=row.key == state.aisle" };
  assert.deepEqual(messages(grouped({ ...chips, do: [{ set: { state: "aisle", value: "=row.key" } }] }), { scripts }), [], "a chip that sets the screen's state is fine");
  assert.deepEqual(messages(grouped({ ...chips, do: [{ update: { record: "=row", set: { done: true } } }] }), { scripts }), [
    `screens.list.content[0].do: ${refusal("update")}`
  ]);
  const list = { type: "list", rows: "=data.byAisle", title: "=row.key", empty: "Nothing yet." };
  assert.deepEqual(messages(grouped({ ...list, onOpen: [{ markObsolete: { record: "=row" } }] }), { scripts }), [
    `screens.list.content[0].onOpen: ${refusal("markObsolete")}`,
    `screens.list.content[0].onOpen: ${neverAsks}`
  ]);
  // A table of a totals query's groups is refused for its columns too (a table compares figures); its tap so.
  const table = { type: "table", rows: "=data.byAisle", columns: [{ label: "Aisle", value: "=row.key" }], empty: "Nothing yet." };
  const tapped = messages(grouped({ ...table, onRowClick: [{ markObsolete: { record: "=row" } }] }), { scripts }).filter((line) => line.includes("onRowClick:"));
  assert.deepEqual(tapped, [`screens.list.content[0].onRowClick: ${refusal("markObsolete")}`, `screens.list.content[0].onRowClick: ${neverAsks}`]);
});
