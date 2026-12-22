import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { checkStyle } from "../../packages/apps/src/server/appStyle.js";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { NO_PARENT } from "../../packages/apps/src/shared/screenShape.js";
import { toIds, toNames } from "../../packages/apps/src/shared/definitions.js";
import { appGuide } from "../../packages/apps/src/shared/appGuide.js";
import { rowStepPlaces } from "../../packages/apps/src/shared/listParts.js";
import { field } from "../support/appFields.mjs";

// Screens that make sense (D-167): Material 3's list, filter chips and FAB, the platform's back arrow and title below
// the top level, and one purpose a screen. What the save check accepts and refuses, in its words.
const tables = [
  {
    id: "t_items",
    key: "items",
    label: "Items",
    obsolete: false,
    fields: [field("f_name", "name", "text", { required: true }), field("f_aisle", "aisle", "text"), field("f_done", "done", "yesno"), field("f_qty", "qty", "number"), field("f_price", "price", "money")]
  }
];
// A table people act on compares figures (D-173): what each costs and how many.
const figures = [{ label: "Item", value: "=row.name" }, { label: "How many", value: "=row.qty" }, { label: "Price", value: "=row.price" }];
// Putting a record away says so, with Undo in the snackbar (D-232).
const remove = { label: "Remove", icon: "close", do: [{ markObsolete: { record: "=row" } }, { notify: "Removed." }] };
const list = (extra = {}) => ({
  type: "list",
  rows: "=data.all",
  title: "=row.name",
  supporting: "=row.aisle",
  leading: { checkbox: { checked: "=row.done", do: [{ update: { record: "=row", set: { done: true } } }], undo: [{ update: { record: "=row", set: { done: false } } }] } },
  trailing: { text: "=row.qty" },
  onOpen: [{ go: { screen: "item", params: { id: "=row.id" } } }],
  groupBy: "=row.aisle",
  empty: "Nothing to buy.",
  ...extra
});
const app = (content = [list()]) => ({
  home: "list",
  navigation: { items: [{ screen: "list", label: "List", icon: "check" }] },
  screens: {
    list: { state: { picked: { type: "string", default: "" } }, data: { all: { from: "items" } }, content },
    item: {
      params: { id: { type: "string" } },
      title: "=data.item.name",
      parent: "list",
      data: { item: { record: "items", id: "=params.id" } },
      content: [{ type: "field", label: "Aisle", value: "=data.item.aisle" }]
    }
  }
});
/** The save check's problems with `definition` on `own` tables, each as "path: message". */
const messages = (definition, own = tables, options = {}) => checkApp(definition, own, options).map((error) => `${error.path}: ${error.message}`);

test("a list with lines, a leading checkbox, trailing text, an open, headings and an empty state passes", () => {
  assert.deepEqual(messages(app()), []);
  assert.deepEqual(messages(app([list({ leading: { icon: "star" }, trailing: { menu: [{ label: "Edit", icon: "edit", do: [{ openDialog: "edit" }] }, remove] } }),
    { type: "dialog", key: "edit", content: [{ type: "text", value: "Edit" }] }])), []);
  assert.deepEqual(messages(app([list({ leading: { avatar: "=row.name" }, trailing: { button: remove }, overline: "=row.aisle" })])), []);
});

test("a list's lines, leading, trailing, open and empty are each said wrong in words", () => {
  const broken = list({ title: undefined, supporting: { text: "x" }, leading: { icon: "star", avatar: "=row.name" }, trailing: { badge: "1" }, onOpen: [], empty: "=row.name" });
  delete broken.title;
  assert.deepEqual(messages(app([broken])), [
    "screens.list.content[0].title: is each item's first line: words, or a formula of the row such as \"=row.name\".",
    'screens.list.content[0].supporting: is a line of each item: words, or a formula of the row such as "=row.name".',
    'screens.list.content[0].leading: is one of { "icon": "check" } (or a formula of the row giving an icon, with a "tone"), { "avatar": "=row.photo" } or { "checkbox": { "checked": "=row.done", "do": [steps], "undo": [steps] } }.',
    'screens.list.content[0].trailing: is one of { "text": "=row.amount" }, { "chip": { "value": "=row.state", "tone": "=row.late ? \\"danger\\" : \\"neutral\\"" } }, { "button": { "label": "Remove", "icon": "close", "do": [steps] } }, { "menu": [{ "label": "Edit", "do": [steps] }] } or { "switch": { "checked": "=row.on", "do": [steps], "undo": [steps] } }.',
    "screens.list.content[0].onOpen: needs at least one step, run on the item's row, opening it.",
    'screens.list.content[0].empty: is what the list says when it has nothing, in plain words (at most 120 characters), such as "Nothing to buy."'
  ]);
  const controls = list({
    leading: { checkbox: { checked: "done", do: [], ticked: true } },
    trailing: { menu: [{ label: "=row.name", icon: "bin", do: [{ update: { record: "=row", set: { gone: true } } }] }] }
  });
  assert.deepEqual(messages(app([controls])), [
    'screens.list.content[0].trailing.menu[0].do[0].update.set.gone: items has no field "gone". Did you mean "done"?',
    "screens.list.content[0].leading.checkbox.ticked: a checkbox has only checked, do and undo.",
    "screens.list.content[0].leading.checkbox.checked: is a formula of the row saying whether it's ticked, such as \"=row.done\".",
    "screens.list.content[0].leading.checkbox.do: needs at least one step, run on the item's row, ticking it.",
    'screens.list.content[0].trailing.menu[0].label: is the action\'s name in plain words, 1 to 40 characters, such as "Remove".',
    "screens.list.content[0].trailing.menu[0].icon: must be an icon the app-building guide names: a part icon (such as add, edit or done) or an app icon (such as delete, dinnerDining or kitchen)."
  ]);
});

test("a checkbox is only ever an item's leading control, apart from its open", () => {
  assert.deepEqual(messages(app([list({ leading: undefined, trailing: { checkbox: { checked: "=row.done", do: [{ notify: "Ticked" }] } } })])), [
    "screens.list.content[0].trailing.checkbox: a checkbox is the item's leading control, and the rest of the item opens it, so the two never overlap (Material 3): put it in leading."
  ]);
});

test("a list of a script's rows takes only steps that hand the row on (D-166)", () => {
  const scripted = app([list({ rows: "=data.low", leading: { checkbox: { checked: "=row.done", do: [{ update: { record: "=row", set: { done: true } } }] } } })]);
  scripted.screens.list.data.low = { script: "low" };
  assert.deepEqual(messages(scripted), [
    'screens.list.content[0].leading.checkbox.do: a script\'s row isn\'t a record this screen can change with "update": hand its fields to a script instead, as { "runScript": { "script": "<action>", "input": { "id": "=row.id" } } }.'
  ]);
});

test("filter chips have a label and a picked state from the row, and steps on it", () => {
  const chips = { type: "chips", rows: "=data.all", label: "=row.name", selected: "=row.id in state.picked.split(\",\")", do: [{ set: { state: "picked", value: "=row.id" } }] };
  assert.deepEqual(messages(app([chips])), []);
  assert.deepEqual(messages(app([{ type: "chips", rows: "=data.all", label: "", selected: "yes" }])), [
    "screens.list.content[0].label: is each chip's words: a formula of the row such as \"=row.name\".",
    'screens.list.content[0].selected: is a formula of the row saying whether its chip is picked, such as "=row.id in state.chosen.split(\\",\\")".',
    "screens.list.content[0].do: needs at least one step, run on the tapped chip's row."
  ]);
});

// The chips' picks narrow a list by the records' ids (D-167, amended): a record's id is matched as ids are, with ==, != or in.
test("a list query matches the records picked by their ids, and only with ==, != or in", () => {
  const picked = (where) => {
    const definition = app([list()]);
    definition.screens.list.data.picked = { from: "items", where };
    return messages(definition);
  };
  assert.deepEqual(picked("=id in state.picked.split(\",\")"), []);
  assert.deepEqual(picked("=id != state.picked"), []);
  assert.deepEqual(picked("=id < state.picked"), [
    'screens.list.data.picked.where: a record\'s id is matched with ==, != or in, like "=id == params.id" or "=id in state.picked.split(\\",\\")".'
  ]);
});

test("a screen has at most one FAB, in its own content, with words and steps", () => {
  const fab = { type: "fab", label: "Add an item", icon: "add", do: [{ openDialog: "add" }] };
  const dialog = { type: "dialog", key: "add", content: [{ type: "text", value: "Add" }] };
  assert.deepEqual(messages(app([fab, dialog])), []);
  assert.deepEqual(messages(app([fab, { ...fab }, dialog])), ["screens.list.content[1]: a screen has at most one FAB: its one main action."]);
  assert.deepEqual(messages(app([{ type: "row", content: [fab] }, dialog])), [
    "screens.list.content[0].content[0]: a FAB floats over its screen: put it in the screen's own content, not inside another part."
  ]);
  assert.deepEqual(messages(app([{ type: "fab", icon: "add" }])), [
    'screens.list.content[0].label: is what the button does, in a few words or a formula, such as "Add an item".',
    'screens.list.content[0].do: needs at least one step, such as { "openDialog": "add" }.'
  ]);
});

const ONE_PURPOSE = "one purpose a screen (Material 3): show the record, and edit it or add to its lists in dialogs.";
const editForm = { type: "form", record: "=data.item", fields: ["name"], buttons: [{ type: "button", label: "Save", do: [{ update: { record: "=data.item", set: "=form.values" } }] }] };
const addForm = { type: "form", table: "items", fields: ["name"], buttons: [{ type: "button", label: "Add", do: [{ create: { table: "items", values: "=form.values" } }] }] };
const itemScreen = (content) => {
  const definition = app();
  definition.screens.item = { ...definition.screens.item, data: { ...definition.screens.item.data, all: { from: "items" } }, content };
  return definition;
};

test("one purpose a screen: two forms outside dialogs are refused", () => {
  assert.deepEqual(messages(itemScreen([editForm, addForm])), [`screens.item.content[1]: ${ONE_PURPOSE}`]);
  assert.deepEqual(messages(itemScreen([editForm, { type: "dialog", key: "add", content: [addForm] }])), []);
});

test("one purpose a screen: a form beside a list or table whose rows are changed in place is refused", () => {
  const table = { type: "table", rows: "=data.all", columns: figures, rowActions: [{ type: "button", label: "Remove", do: remove.do }], empty: "Nothing yet." };
  assert.deepEqual(messages(itemScreen([editForm, table])), [`screens.item.content[0]: ${ONE_PURPOSE}`]);
  assert.deepEqual(messages(itemScreen([editForm, list({ leading: undefined, onOpen: undefined, trailing: { button: remove } })])), [`screens.item.content[0]: ${ONE_PURPOSE}`]);
  const flip = [{ update: { record: "=row", set: { done: "=row.done != true" } } }];
  assert.deepEqual(messages(itemScreen([editForm, list({ leading: undefined, onOpen: undefined, trailing: { switch: { checked: "=row.done", do: flip, undo: flip } } })])), [`screens.item.content[0]: ${ONE_PURPOSE}`]);
  // Rows that only open, or a form in a dialog, leave the screen one purpose.
  assert.deepEqual(messages(itemScreen([editForm, { ...table, rowActions: undefined }])), []);
  assert.deepEqual(messages(itemScreen([{ type: "dialog", key: "edit", content: [editForm] }, table])), []);
});

test("one purpose a screen: each tab is a page of its own", () => {
  const table = { type: "table", rows: "=data.all", columns: figures, swipe: { label: "Got it", do: [{ update: { record: "=row", set: { done: true } } }] }, empty: "Nothing yet." };
  assert.deepEqual(messages(itemScreen([{ type: "tabs", tabs: [{ title: "Items", content: [table] }, { title: "Change", content: [editForm] }] }])), []);
  assert.deepEqual(messages(itemScreen([editForm, { type: "tabs", tabs: [{ title: "Items", content: [table] }] }])), [`screens.item.content[0]: ${ONE_PURPOSE}`]);
});

const BACK = "the platform's back arrow does this: remove the button.";
test("below the top level, a button that only goes to the screen's parent or to a screen that opens it is refused", () => {
  const back = (go) => itemScreen([{ type: "button", label: "Back", do: [{ go }] }]);
  assert.deepEqual(messages(back({ screen: "list" })), [`screens.item.content[0].do: this button only goes back to "list": ${BACK}`]);
  // The screen that opens it, without being its parent, with its own params handed back.
  const opened = itemScreen([]);
  opened.screens.edit = { params: { id: { type: "string" } }, parent: "list", data: { item: { record: "items", id: "=params.id" } }, content: [{ type: "row", content: [{ type: "button", label: "Cancel", do: [{ go: { screen: "item", params: { id: "=params.id" } } }] }] }] };
  opened.screens.item.content = [{ type: "button", label: "Edit", do: [{ go: { screen: "edit", params: { id: "=params.id" } } }] }];
  assert.deepEqual(messages(opened), [`screens.edit.content[0].content[0].do: this button only goes back to "item": ${BACK}`]);
  // Somewhere else, another record, more steps, or a top-level screen's button: not a way back.
  const elsewhere = structuredClone(opened);
  elsewhere.screens.edit.content[0].content[0].do = [{ go: { screen: "item", params: { id: "=data.item.name" } } }];
  assert.deepEqual(messages(elsewhere), []);
  assert.deepEqual(messages(itemScreen([{ type: "button", label: "Done", do: [{ notify: "Saved." }, { go: { screen: "list" } }] }])), []);
  assert.deepEqual(messages(app([list(), { type: "button", label: "Items", do: [{ go: { screen: "item", params: { id: "=state.picked" } } }] }])), []);
});

// A page of an item's place (its own id, and its item's) whose "Back to item" hands the item back under the name the item
// screen takes: still only the way back.
test("below the top level, a button going back to its opener with this screen's own params under other names is refused", () => {
  const nested = itemScreen([{ type: "button", label: "Where", do: [{ go: { screen: "place", params: { item: "=params.id", place: "=data.item.id" } } }] }]);
  nested.screens.place = {
    params: { item: { type: "string" }, place: { type: "string" } },
    parent: "list",
    title: "Where to buy it",
    content: [{ type: "button", label: "Back to item", do: [{ go: { screen: "item", params: { id: "=params.item" } } }] }]
  };
  assert.deepEqual(messages(nested), [`screens.place.content[0].do: this button only goes back to "item": ${BACK}`]);
  // Another record of the screen that opens it is somewhere else.
  nested.screens.place.content[0].do[0].go.params.id = "=params.place";
  assert.deepEqual(messages(nested), []);
});

test("a screen's title is words or a formula of its records, and its parent another screen it can open", () => {
  const titled = app();
  titled.screens.item.title = "=data.item.shelf";
  assert.deepEqual(messages(titled), ['screens.item.title: items has no field "shelf".']);
  titled.screens.item.title = { text: "Item" };
  assert.deepEqual(messages(titled), ['screens.item.title: is the screen\'s title in its top bar: words (at most 80 characters), or a formula such as "=data.item.name".']);
  const parented = app();
  parented.screens.item.parent = "shelf";
  assert.deepEqual(messages(parented), ["screens.item.parent: must name another screen of this app, where its back arrow goes: list."]);
  parented.screens.list.parent = "item";
  parented.screens.item.parent = "list";
  assert.deepEqual(messages(parented), ["screens.list.parent: a screen in the navigation has no back arrow, so it has no parent: leave parent out."]);
  const needs = app();
  needs.screens.shop = { content: [{ type: "text", value: "Shop" }], parent: "item" };
  assert.deepEqual(messages(needs), ['screens.shop.parent: "item" needs "id", which this screen doesn\'t have: a parent opens with this screen\'s own params.']);
});

// Below the top level every screen names its parent (D-211); the top level, a public screen and a view's copy don't, and
// until the first screen and the navigation are right no screen is told it lacks one.
const NO_PARENT_WORDS = 'has no "parent": below the top level every screen names the screen it sits under, which the app\'s navigation and the Builder follow to know where it is (a lesson\'s parent is the screen listing it). Give the screen its parent\'s params too: a parent opens with them.';
const withShop = (shop = {}) => {
  const definition = app();
  definition.screens.shop = { content: [{ type: "text", value: "Shop" }], ...shop };
  return definition;
};
test("below the top level, a screen without a parent is refused, in these words", () => {
  assert.equal(NO_PARENT, NO_PARENT_WORDS);
  assert.deepEqual(messages(withShop()), [`screens.shop.parent: ${NO_PARENT_WORDS}`]);
});
test("the app's first screen needs no parent when the navigation doesn't list it", () => {
  const definition = withShop();
  definition.navigation.items = [{ screen: "shop", label: "Shop", icon: "shop" }];
  assert.deepEqual(messages(definition), []);
});
test("a screen in the navigation needs no parent", () => {
  const definition = withShop();
  definition.navigation.items.push({ screen: "shop", label: "Shop", icon: "shop" });
  assert.deepEqual(messages(definition), []);
});
test("a public screen needs no parent", () => {
  const definition = withShop({ public: true });
  definition.public = { home: "shop" };
  assert.deepEqual(messages(definition), []);
});
test("a view's copy needs no parent", () => {
  const definition = app();
  definition.screens["view-deals"] = { copiedFrom: { view: "deals", version: 1 }, content: [{ type: "text", value: "Deals" }] };
  definition.screens.list.content.push({ type: "view", screen: "view-deals" });
  assert.deepEqual(messages(definition), []);
});
// A save that moves no screen on an app saved before D-211 (a view's copy updated, a test kept): checkApp's
// `parents: false` asks for no missing parent, while a parent the app names is still checked.
test("a save that moves no screen asks for no missing parent, yet still refuses a parent that names no screen", () => {
  const unasked = (definition) => messages(definition, tables, { parents: false });
  assert.deepEqual(unasked(withShop()), []);
  assert.deepEqual(unasked(withShop({ parent: "nowhere" })), ["screens.shop.parent: must name another screen of this app, where its back arrow goes: list, item."]);
});
test("until the first screen and the navigation are right, only they are refused, never a screen's missing parent", () => {
  const cases = [
    [(definition) => (definition.home = "nowhere"), ['home: "nowhere" must name one of the screens: list, item, shop.']],
    [(definition) => definition.navigation.items.push({ screen: "gone", label: "Gone", icon: "shop" }), ['navigation.items[1].screen: screen "gone" doesn\'t exist.']],
    [(definition) => definition.navigation.items.push("shop"), ['navigation.items[1]: is a destination of the navigation: { "screen": "<a screen>", "label": "<its name>", "icon": "<an icon>" }.']],
    [(definition) => (definition.screens.settings = { content: [{ type: "text", value: "Settings" }] }), ['screens.settings: is the platform\'s own Settings page (/apps/<app>/settings), which lists the screens your navigation marks "settings": true: give this screen another name, and mark it "settings": true in the navigation.']],
    [(definition) => {
      definition.screens["view-deals"] = { copiedFrom: { view: "deals", version: 1 }, content: [{ type: "text", value: "Deals" }] };
      definition.home = "view-deals";
    }, ["home: a copy of a view can't be the app's first screen."]]
  ];
  for (const [change, expected] of cases) {
    const definition = withShop();
    change(definition);
    assert.deepEqual(messages(definition), expected);
  }
});

test("a list's row formulas and steps, and a screen's title, are stored by field ids and shown by names", () => {
  const { definition, errors } = toIds(app(), tables);
  assert.deepEqual(errors, []);
  const [stored] = definition.screens.list.content;
  assert.deepEqual([stored.title, stored.supporting, stored.groupBy, stored.trailing.text, stored.leading.checkbox.checked], ["=row.f_name", "=row.f_aisle", "=row.f_aisle", "=row.f_qty", "=row.f_done"]);
  assert.deepEqual(stored.leading.checkbox.do, [{ update: { record: "=row", set: { f_done: true } } }]);
  assert.equal(definition.screens.item.title, "=data.item.f_name");
  assert.deepEqual(toNames(definition, tables), app());
  assert.deepEqual(rowStepPlaces(stored).map(([place]) => place), ["onOpen", "leading/checkbox/do", "leading/checkbox/undo"]);
});

test("a public screen can't have a list or chips yet", () => {
  const visible = (content) => {
    const definition = app(content);
    definition.public = { home: "list", tables: { items: { can: ["list", "get"], rows: "all", read: ["name", "aisle", "done", "qty"] } } };
    definition.screens.list.public = true;
    definition.screens.item.public = true;
    return definition;
  };
  assert.deepEqual(messages(visible([list()])), [
    "screens.list.content[0]: a list part is for the home's people: a public screen can't have one yet; use a table."
  ]);
  assert.deepEqual(messages(visible([{ type: "chips", rows: "=data.all", label: "=row.name", selected: "=row.done", do: [{ notify: "Picked" }] }])), [
    "screens.list.content[0]: a chips part is for the home's people: a public screen can't have one yet; use a table."
  ]);
});

test("a table's empty state is plain words", () => {
  const table = { type: "table", rows: "=data.all", columns: [{ label: "Item", value: "=row.name" }], empty: "Nothing yet." };
  assert.deepEqual(messages(app([table])), []);
  assert.deepEqual(messages(app([{ ...table, empty: "" }])), [
    'screens.list.content[0].empty: is what the list says when it has nothing, in plain words (at most 120 characters), such as "Nothing to buy."'
  ]);
});

test("the app's guide tells its bot about a list's taps, chips, a FAB and a screen's title and parent", () => {
  const definition = app([
    list({ trailing: { menu: [remove] } }),
    { type: "chips", rows: "=data.all", label: "=row.name", selected: "=row.done", do: [{ notify: "Picked" }] },
    { type: "fab", label: "Add an item", do: [{ notify: "Add" }] }
  ]);
  const guide = appGuide({ name: "Shop", definition, tables });
  for (const line of [
    '- list of =data.all, each item =row.name over =row.aisle, under headings by =row.aisle',
    '  - tapping an item opens the screen item with {"id":"=row.id"}',
    '  - its checkbox, ticked when =row.done: ticking it changes =row (done); unticking it changes =row (done)',
    '  - in each item\'s menu, button Remove: puts away =row',
    '- filter chips of =data.all, each =row.name, picked when =row.done; tapping one says Picked',
    '- floating button Add an item: says Add',
    'Its title: =data.item.name',
    "It sits under the screen list"
  ]) assert.ok(guide.includes(line), line);
});

// The Builder's skill (building-apps.md) teaches these screens by example; a model copies them as they are written, so
// every part its "Screens that make sense" shows passes the save check as written, on the screen it belongs on (a
// record's page for its fields, its Edit and its bar actions), with the data, values and dialogs it names; and so do its
// small complete example and its style's example.
const skillText = () => readFile(new URL("../../packages/bots/skills/building-apps.md", import.meta.url), "utf8");
/** Every JSON object in a text that starts with `opening` (such as '{ "type"'), parsed. */
function examplesIn(text, opening) {
  const found = [];
  for (let start = text.indexOf(opening); start >= 0; start = text.indexOf(opening, start + 1)) {
    let depth = 0;
    let end = start;
    for (let quoted = false; end < text.length; end += 1) {
      const character = text[end];
      if (quoted) {
        if (character === "\\") end += 1;
        else if (character === '"') quoted = false;
      } else if (character === '"') quoted = true;
      else if (character === "{") depth += 1;
      else if (character === "}" && --depth === 0) break;
    }
    found.push(JSON.parse(text.slice(start, end + 1)));
    start = end;
  }
  return found;
}

test("every part the Builder's skill shows for screens that make sense passes the save check as written", async () => {
  const skill = await skillText();
  const section = skill.slice(skill.indexOf("Screens that make sense"), skill.indexOf("- Parts ("));
  // A screen value's declaration ({ "type": "string", "default": "" }) is no part.
  const parts = examplesIn(section, '{ "type"').filter((found) => !("default" in found));
  // The chips that narrow a list (D-191), then those that pick several things.
  assert.deepEqual(parts.map((part) => part.type), ["records", "records", "select", "list", "list", "chips", "chips", "fab", "input", "input", "actions", "supporting"]);
  const own = [
    { id: "t_items", key: "items", label: "Items", obsolete: false, fields: [field("f_name", "name", "text", { required: true }), field("f_aisle", "aisle", "text"), field("f_qty", "qty", "number"), field("f_used", "used", "number"), field("f_left", "left", "text"), field("f_days", "days_left", "number")] },
    { id: "t_chores", key: "chores", label: "Chores", obsolete: false, fields: [field("c_name", "name", "text", { required: true }), field("c_done", "done", "yesno")] },
    { id: "t_shops", key: "shops", label: "Shops", obsolete: false, fields: [field("s_name", "name", "text", { required: true })] },
    { id: "t_topics", key: "topics", label: "Topics", obsolete: false, fields: [field("o_name", "name", "text", { required: true })] },
    { id: "t_plants", key: "plants", label: "Plants", obsolete: false, fields: [field("p_name", "name", "text", { required: true }), field("p_room", "room", "text")] }
  ];
  for (const part of parts) {
    const written = JSON.stringify(part);
    // The dialogs it opens that it doesn't hold itself.
    const opened = [...written.matchAll(/"openDialog":"(\w+)"/gu)].map((match) => match[1]).filter((key) => key !== part.key);
    const dialogs = [...new Set(opened)].map((key) => ({ type: "dialog", key, content: [{ type: "text", value: key }] }));
    const onRecord = part.type === "actions" || written.includes("data.item.") || written.includes('"=data.item"');
    const definition = {
      home: "items",
      navigation: { items: [{ screen: "items", label: "Items", icon: "box" }] },
      screens: {
        items: {
          state: { chosen: { type: "string", default: "" }, picked: { type: "string", default: "" }, search: { type: "string", default: "" }, status: { type: "string", default: "" }, topics: { type: "list", default: [] } },
          // statuses: the values a list is narrowed by, from a totals query (D-191's chips).
          data: { items: { from: "items" }, known: { from: "items" }, low: { from: "items", where: "=qty < 1.0" }, chores: { from: "chores" }, shops: { from: "shops" }, picked_item: { record: "items", id: "=state.picked" }, statuses: { from: "items", groupBy: "aisle" }, topics: { from: "topics" } },
          // A section title (size "title") names what follows the screen's first part (D-173).
          content: onRecord ? [{ type: "list", rows: "=data.items", title: "=row.name", onOpen: [{ go: { screen: "item", params: { id: "=row.id" } } }], empty: "No items yet." }] : [...(part.type === "text" ? [{ type: "field", label: "Aisle", value: "=data.picked_item.aisle" }] : []), part, ...dialogs]
        },
        item: { params: { id: { type: "string" } }, title: "=data.item.name", parent: "items", data: { item: { record: "items", id: "=params.id" } }, content: onRecord ? [part, ...dialogs] : [{ type: "text", value: "=data.item.aisle" }] }
      }
    };
    assert.deepEqual(messages(definition, own), [], written);
  }
});

test("the Builder's skill's small complete example and its style's example pass the save check as written", async () => {
  const skill = await skillText();
  const example = skill.slice(skill.indexOf("A small complete example"), skill.indexOf("Calculated fields (a table's own formulas"));
  const [definition] = examplesIn(example, '{ "home"');
  const contacts = { id: "t_contacts", key: "contacts", label: "Contacts", obsolete: false, fields: [field("k_name", "name", "text", { required: true }), field("k_email", "email", "email"), field("k_phone", "phone", "phone")] };
  assert.deepEqual(messages(definition, [contacts]), []);
  assert.deepEqual(Object.keys(definition.screens), ["people", "person"]);
  const look = skill.slice(skill.indexOf("The app's own look:"));
  const style = JSON.parse(`"${/- Example: "style": "((?:[^"\\\\]|\\\\.)*)"/u.exec(look)[1]}"`);
  assert.deepEqual(checkStyle(style).errors, []);
  assert.equal(/#[0-9a-f]{3,6}\b/iu.test(style), false, "its colours are the theme's roles");
});
