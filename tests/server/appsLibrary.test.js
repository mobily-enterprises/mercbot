import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { toIds, toNames } from "../../packages/apps/src/shared/definitions.js";
import { expandApp } from "../../packages/apps/src/shared/library.js";
import { NO_PARENT } from "../../packages/apps/src/shared/screenShape.js";
import { field } from "../support/appFields.mjs";

// The library of ready-made pieces (D-177): a records piece shows a table's records in one of nine kinds, checked by
// names before it's expanded (its kind's settings, and whether the kind fits the table), and runs as the parts it
// stands for; the Builder is refused a free part a piece would do, with the piece written out.
const tables = [{
  id: "t_items",
  key: "items",
  label: "Items",
  obsolete: false,
  fields: [
    field("f_name", "name", "text", { required: true }), field("f_qty", "qty", "number"), field("f_aisle", "aisle", "text"),
    field("f_status", "status", "choice", { choices: ["new", "done"] }), field("f_bought", "bought_on", "date"),
    field("f_done", "done", "yesno"), field("f_photo", "photo", "image"), field("f_twice", "twice", "number", { formula: "qty * 2" })
  ]
}];
const app = (content, data = {}) => ({
  home: "list",
  navigation: { items: [{ screen: "list", label: "List", icon: "check" }] },
  screens: {
    list: { data, content },
    item: { params: { id: { type: "string" } }, title: "=data.item.name", parent: "list", data: { item: { record: "items", id: "=params.id" } }, content: [{ type: "field", label: "Quantity", value: "=data.item.qty" }] }
  }
});
const messages = (definition, options, given = tables) => checkApp(definition, given, options).map((error) => `${error.path}: ${error.message}`);
const piece = (extra = {}) => ({ type: "records", kind: "list", from: "items", name: "item", title: "=row.name", supporting: "=row.aisle", empty: "Nothing yet.", ...extra });
const at = "screens.list.content[0]";
/** The app with a records piece on its list, and `item` as its record's page. */
const withItem = (item) => ({ ...app([piece()]), screens: { ...app([piece()]).screens, item } });
/** A script's rows ticked by its steps: a source that answers them, and the actions that tick and untick one. */
const SCRIPTS = [{ key: "due", kind: "source", params: [], writes: false }, { key: "done", kind: "action", params: [], writes: true }, { key: "undone", kind: "action", params: [], writes: true }];
const run = (script) => [{ runScript: { script, input: { id: "=row.id" } } }];

test("a records piece of each kind that fits its table is saved", () => {
  for (const extra of [
    { tick: "done", remove: true },
    { add: "quick" },
    { open: "item", add: false },
    { kind: "cards", image: "=row.photo" },
    { kind: "gallery", image: "=row.photo" },
    { kind: "feed", time: "bought_on", text: "=row.aisle" },
    { kind: "board", column: "status" },
    { kind: "calendar", date: "bought_on" },
    { kind: "timeline", start: "bought_on", end: "bought_on" },
    { kind: "table", columns: [{ label: "Name", value: "=row.name" }, { label: "Aisle", value: "=row.aisle" }, { label: "Quantity", value: "=row.qty" }] }
  ]) assert.deepEqual(messages(app([piece(extra)])), [], JSON.stringify(extra));
});

test("a kind that doesn't fit its table is refused, naming the fields that would fit or the kind to use instead", () => {
  assert.deepEqual(messages(app([piece({ kind: "board", column: "aisle" })])), [`${at}.column: is the choice field whose choices are the board's columns: items has status.`]);
  assert.deepEqual(messages(app([piece({ kind: "calendar", date: "name" })])), [`${at}.date: is the date field a calendar places each record on: items has bought_on.`]);
  assert.deepEqual(messages(app([piece({ kind: "gallery" })])), [`${at}.image: is each tile's picture, such as "=row.photo": items has photo; without pictures, use a list or cards.`]);
  assert.deepEqual(messages(app([piece({ kind: "table", columns: [{ label: "Name", value: "=row.name" }] })])), [
    `${at}.columns: is a table's columns, at least three with a figure among them, each { "label": "Cost", "value": "=row.cost" }: a table compares figures across columns; for things to open or tick, use a list.`
  ]);
  assert.deepEqual(messages(app([piece({ kind: "map" })])), [`${at}.kind: a map needs a place field and a map service, and this Mercbot has neither yet: use a list or cards.`]);
  assert.deepEqual(messages(app([piece({ tick: "aisle" })])), [`${at}.tick: is the yes/no field a tick sets: items has done.`]);
});

test("a setting another kind takes, a missing name or empty words, and a misspelt field are each refused at the piece", () => {
  assert.deepEqual(messages(app([piece({ column: "status" })])), [`${at}.column: the list kind doesn't take column; board does.`]);
  assert.deepEqual(messages(app([piece({ name: undefined })])), [`${at}.name: is one record in lowercase words, such as "plant", for its buttons and forms ("Add a plant", "Remove this plant?").`]);
  assert.deepEqual(messages(app([piece({ empty: undefined })])), [`${at}.empty: is what it says when there are no records, in plain words (at most 120 characters), such as "No plants yet."`]);
  assert.deepEqual(messages(app([piece({ tick: "dnoe" })])), [`${at}.tick: items has no field "dnoe". Did you mean "done"?`]);
  // A formula of the row is checked as the part it stands for runs it, and named at the piece.
  assert.deepEqual(messages(app([piece({ supporting: "=row.aisel" })])), [`${at}.supporting: items has no field "aisel". Did you mean "aisle"?`]);
  assert.deepEqual(messages(app([piece({ kind: "board", column: "status", supporting: "=row.qty + 'x'" })])), [`${at}.supporting: no such overload: double + string`]);
});

test("a list piece runs as a list query, a list with its tick and Undo, an edit dialog with Remove, and a FAB with its add form", () => {
  const screen = expandApp(app([piece({ tick: "done", remove: true })]), tables).screens.list;
  assert.deepEqual(screen.data, { items_shown: { from: "items", sort: "name" }, items_open: { record: "items", id: "=state.items_open" } });
  const [list, edit, fab, add] = screen.content;
  assert.deepEqual(list.leading, { checkbox: { checked: "=row.done", do: [{ update: { record: "=row", set: { done: true } } }] } });
  assert.deepEqual(list.onOpen, [{ set: { state: "items_open", value: "=row.id" } }, { openDialog: "edit_items" }]);
  // Its form's fields are the ones people type: a calculated field is left out.
  assert.deepEqual(edit.content[0].fields, ["name", "qty", "aisle", "status", "bought_on", "done", "photo"]);
  // Its Remove asks nothing, as a record page's: it says "Removed." with Undo, since the record can come back (D-232).
  assert.deepEqual(edit.content[0].buttons.map((button) => [button.label, button.confirm ?? null, button.do.at(-1)]), [["Save", null, { notify: "Saved." }], ["Remove", null, { notify: "Removed." }]]);
  assert.deepEqual([fab.type, fab.label, add.title], ["fab", "Add an item", "Add an item"]);
  // A quick add types each record's title; a feed is newest first.
  assert.deepEqual(expandApp(app([piece({ add: "quick" })]), tables).screens.list.content[0].onEnter, [{ create: { table: "items", values: { name: "=input.value" } } }]);
  assert.equal(expandApp(app([piece({ kind: "feed", time: "bought_on", text: "=row.aisle" })]), tables).screens.list.data.items_shown.sort, "-bought_on");
});

test("a piece's fields and formulas go to ids and back, so a field's new name carries into the piece", () => {
  const sent = app([piece({ kind: "board", column: "status", supporting: "=row.aisle", fields: ["name", "status"], where: "=qty > 0" })]);
  const { definition: stored, errors } = toIds(sent, tables);
  assert.deepEqual(errors, []);
  assert.deepEqual([stored.screens.list.content[0].from, stored.screens.list.content[0].column, stored.screens.list.content[0].fields], ["t_items", "f_status", ["f_name", "f_status"]]);
  const renamed = structuredClone(tables);
  renamed[0].fields.find((entry) => entry.id === "f_aisle").key = "shelf";
  const read = toNames(stored, renamed).screens.list.content[0];
  assert.deepEqual([read.supporting, read.where, read.column], ["=row.shelf", "=qty > 0", "status"]);
});

test("the Builder is refused a free list of a table's records on a screen it changes, with the piece written out; templates keep theirs", () => {
  const free = app([{ type: "list", rows: "=data.all", title: "=row.name", onOpen: [{ go: { screen: "item", params: { id: "=row.id" } } }], empty: "None." }], { all: { from: "items", sort: "name" } });
  assert.deepEqual(messages(free, { before: null }), [
    `${at}: shows a table's records, which a ready-made records piece does, with its form, Add and Undo (D-177): write {"type":"records","kind":"list","from":"items","sort":"name","title":"=row.name","open":"item","add":false,"empty":"None."}, then say how a tap opens a record ("open") and how people add one ("add", with "name").`
  ]);
  assert.deepEqual(messages(free), []);
  // A screen the draft leaves as it was keeps its free parts.
  assert.deepEqual(messages(free, { before: structuredClone(free) }), []);
  // A list whose rows come from a script, or whose steps do more than open a record, is the library's to leave be.
  const scripted = app([{ type: "list", rows: "=data.all", title: "=row.name", trailing: { button: { label: "Remove", icon: "close", do: [{ markObsolete: { record: "=row" } }, { notify: "Removed." }] } }, empty: "None." }], { all: { from: "items" } });
  assert.deepEqual(messages(scripted, { before: null }), []);
});

test("a piece's search box finds records by their title, within its own filter", () => {
  const screen = expandApp(app([piece({ search: "Find an item", where: "=qty > 0" })]), tables).screens.list;
  assert.deepEqual(screen.content[0], { type: "input", bind: "state.items_search", label: "Find an item", icon: "search" });
  assert.equal(screen.data.items_shown.where, '=(qty > 0) && (state.items_search == "" || name.lowerAscii().contains(state.items_search.lowerAscii()))');
  assert.deepEqual(messages(app([piece({ search: "Find an item" })])), []);
  assert.deepEqual(messages(app([piece({ kind: "board", column: "status", search: "Find" })])), [`${at}.search: a board shows every record: leave search out.`]);
});

test("a piece's search is refused when its title isn't a text field, since the box would never find anything", () => {
  const withShop = [{ ...tables[0], fields: [...tables[0].fields, field("f_shop", "shop", "link", { target: "t_items" })] }];
  const words = (name) => `${at}.search: a search looks in the words of each record's title, so its title is "=row.<a text field>": "${name}" isn't one, so the box would never find anything. Title the records by a text field, or leave search out.`;
  assert.deepEqual(messages(app([piece({ title: "=row.shop", search: "Find an item" })]), undefined, withShop), [words("shop")]);
  assert.deepEqual(messages(app([piece({ title: "=row.twice", search: "Find an item" })])), [words("twice")]);
  assert.deepEqual(messages(app([piece({ title: "=row.aisle", search: "Find an item" })])), []);
});

const FILTER_WORDS = 'is the field its filter chips narrow the records by, or a list of them, each a choice, text, link, person, yes/no or tags field of its table, such as "status" or ["status", "owner"].';

// D-196: filter chips are part of the piece, so a list is narrowed by a field without the Builder wiring chips, a screen
// value and a filter by hand (it improvised a row of plain buttons and a text box instead).
test("a piece's filter chips narrow its records by a field's values, one at a time, within its own filter and search", () => {
  const screen = expandApp(app([piece({ filter: "status", search: "Find an item", where: "=qty > 0" })]), tables).screens.list;
  assert.deepEqual(screen.content.slice(0, 2).map((part) => part.type), ["input", "chips"], "the search box, then the chips");
  assert.deepEqual(screen.content[1], {
    type: "chips",
    rows: "=data.items_status_values",
    label: '=(row.key == null || row.key == "" ? "None" : row.key) + " · " + string(row.count)',
    selected: "=state.items_status == row.key",
    do: [{ set: { state: "items_status", value: '=state.items_status == row.key ? "" : row.key' } }],
    // Only with two values to choose between, or one picked, so it can be unpicked (D-198).
    showIf: '=size(data.items_status_values) > 1 || state.items_status != ""',
    // Past 6 values the platform draws them as a select named by the field (D-283).
    menu: "status"
  });
  assert.deepEqual(screen.data.items_status_values, { from: "items", where: "=qty > 0", groupBy: "status" }, "the values in use, with how many");
  assert.equal(screen.data.items_shown.where,
    '=((qty > 0) && (state.items_search == "" || name.lowerAscii().contains(state.items_search.lowerAscii()))) && (state.items_status == "" || status == state.items_status)');
  assert.deepEqual(screen.state.items_status, { type: "string", default: "" }, "nothing picked: every record");
  assert.deepEqual(messages(app([piece({ filter: "status" })])), [], "it passes the save check");
  assert.deepEqual(messages(app([piece({ kind: "board", column: "status", filter: "aisle" })])), [], "a board narrows too");
  assert.deepEqual(messages(app([piece({ filter: "nothing" })])), [
    `${at}.filter: items has no field "nothing".`,
    `${at}.filter: ${FILTER_WORDS}`
  ], "a field it hasn't");
  for (const filter of ["qty", "twice"]) {
    assert.deepEqual(messages(app([piece({ filter })])), [`${at}.filter: ${FILTER_WORDS}`], filter);
  }
});

test("the Builder is refused a free list whose tap opens its record's edit dialog: a piece's dialog does that", () => {
  const free = app([
    { type: "list", rows: "=data.all", title: "=row.name", onOpen: [{ set: { state: "picked", value: "=row.id" } }, { openDialog: "edit" }], empty: "None." },
    { type: "dialog", key: "edit", content: [{ type: "text", value: "Edit" }] }
  ], { all: { from: "items" } });
  free.screens.list.state = { picked: { type: "string", default: "" } };
  assert.deepEqual(messages(free, { before: null }), [
    `${at}: shows a table's records, which a ready-made records piece does, with its form, Add and Undo (D-177): write {"type":"records","kind":"list","from":"items","title":"=row.name","open":"dialog","add":false,"empty":"None."}, then say how a tap opens a record ("open") and how people add one ("add", with "name").`
  ]);
});

test("the Builder's second main screen over the records another shows is refused, pointing at the pane or headings", () => {
  const screen = (input) => ({ data: { rows: { script: "plants", input } }, content: [{ type: "list", rows: "=data.rows", title: "=row.name", empty: "None." }] });
  const definition = {
    home: "plants",
    navigation: { items: [{ screen: "plants", label: "Plants", icon: "check" }, { screen: "due", label: "Due", icon: "box" }, { screen: "rooms", label: "Rooms", icon: "tag", settings: true }] },
    screens: { plants: screen({}), due: screen({ only: "due" }), rooms: { content: [piece()] } }
  };
  const overlap = (options) => checkApp(definition, tables, { scripts: [{ key: "plants", kind: "source", params: [], writes: false }], ...options }).filter((error) => error.path === "screens.due");
  assert.deepEqual(overlap({ before: null }).map((error) => error.message), [
    "shows the script plants again, as the main screen plants does: one main screen shows them, a second view of the same records (what's due, the same grouped another way) is that screen's supporting pane ({ \"type\": \"supporting\", ... }) or its headings (\"groupBy\"), never a second main screen in the navigation."
  ]);
  // A template, and a draft that leaves both screens as they were, keep theirs.
  assert.deepEqual(overlap({}), []);
  assert.deepEqual(overlap({ before: structuredClone(definition) }), []);
});

test("a piece shows the rows a script works out, still its table's records, ticked by steps that Undo takes back", () => {
  const due = (extra = {}) => piece({ rows: { script: "due", input: { only: "due" } }, supporting: "=row.words", tick: { checked: "=row.today == true", do: run("done"), undo: run("undone") }, ...extra });
  const saved = (definition) => messages(definition, { scripts: SCRIPTS });
  assert.deepEqual(saved(app([due()])), []);
  const screen = expandApp(app([due()]), tables).screens.list;
  assert.deepEqual(screen.data.items_shown, { script: "due", input: { only: "due" } });
  assert.deepEqual(screen.content[0].leading.checkbox, { checked: "=row.today == true", do: run("done"), undo: run("undone") });
  // Its open, add and remove stay on the table's own records.
  assert.deepEqual(screen.data.items_open, { record: "items", id: "=state.items_open" });
  // A life ring instead of a tick; the script decides what's shown, so no filter, sort or search of the piece's own.
  assert.deepEqual(saved(app([due({ tick: undefined, life: { used: "=row.used", days: "=row.left", label: "=row.words" } })])), []);
  assert.deepEqual(saved(app([due({ life: { used: "=row.used", label: "=row.words" } })])), [
    `${at}.life: a life ring is the item's leading part, as a tick's checkbox is: keep the tick, and put the ring's words in its supporting line.`
  ]);
  assert.deepEqual(saved(app([due({ tick: { checked: "=row.today == true", do: run("done") } })])), [
    `${at}.tick: is a yes/no field a tick sets, or { "checked": "=row.done_today", "do": [steps], "undo": [steps] }: what says it's ticked, what ticking does, and how Undo takes it back (always given).`
  ]);
  assert.deepEqual(saved(app([due({ where: "=qty > 0" })])), [`${at}.where: a script's rows come as the script filters and sorts them: leave where out, or give the script an input for it.`]);
  const { tick: _tick, ...untick } = due();
  assert.deepEqual(saved(app([{ ...untick, kind: "board", column: "status" }])), [`${at}.rows: a board moves a field of its table's own records: give it no rows from a script.`]);
  // A tick's step that can't run on a script's row is named at the tick.
  assert.deepEqual(saved(app([due({ tick: { checked: "=row.today == true", do: [{ update: { record: "=row", set: { done: true } } }], undo: run("undone") } })])), [
    `${at}.tick.do: a script's row isn't a record this screen can change with "update": hand its fields to a script instead, as { "runScript": { "script": "<action>", "input": { "id": "=row.id" } } }.`
  ]);
});

test("a record page piece runs as its record's head, focal value, notices, chips, icon rows, and Edit and Remove", () => {
  const page = (extra = {}) => ({
    ...app([]).screens.item,
    content: [{ type: "record", from: "items", name: "item", subtitle: "=row.aisle", focus: { value: "=row.qty", label: "Left", tone: "=row.qty < 1.0 ? \"danger\" : \"primary\"" }, fields: ["aisle", { field: "bought_on", icon: "clock" }, { value: "=row.qty * 2.0", label: "Twice" }], chips: [{ value: "=row.status", tone: "success" }], notices: [{ text: "Nothing left.", tone: "warning", showIf: "=row.qty < 1.0" }], remove: true, ...extra }]
  });
  assert.deepEqual(messages(withItem(page())), []);
  const shown = expandApp(withItem(page()), tables).screens.item;
  // The page's own query of its record is the one the piece reads (one read a page), never a second of its own.
  assert.deepEqual([shown.data.item, shown.data.items_record], [{ record: "items", id: "=params.id" }, undefined]);
  assert.deepEqual(shown.content.map((part) => part.type), ["header", "focus", "notice", "row", "grid", "actions", "dialog"]);
  assert.deepEqual(shown.content[0], { type: "header", title: "=data.item.name", subtitle: "=data.item.aisle" });
  assert.equal(shown.content[1].tone, '=data.item.qty < 1.0 ? "danger" : "primary"');
  assert.deepEqual(shown.content[4].content.map((row) => [row.label, row.value, row.icon ?? null]), [["aisle", "=data.item.aisle", "notes"], ["bought_on", "=data.item.bought_on", "clock"], ["Twice", "=data.item.qty * 2.0", "tag"]]);
  assert.deepEqual(shown.content[5].content.map((button) => [button.label, button.confirm ?? null]), [["Edit", null], ["Remove", null]], "Remove asks nothing: Undo follows (D-232)");
  assert.deepEqual(shown.content[6].content[0].fields, ["aisle", "bought_on"], "its edit form asks for the table fields it shows");
  // Its names go to ids and back with the rest, and a misspelt one is named at the piece.
  assert.deepEqual(toIds(withItem(page()), tables).errors, []);
  assert.deepEqual(messages(withItem(page({ fields: ["asile"] }))), ['screens.item.content[0].fields[0]: items has no field "asile". Did you mean "aisle"?']);
  // Remove goes back to the screen listing the records; a page without its id or a field list is refused.
  const { parent: _parent, ...orphan } = page();
  assert.deepEqual(messages(withItem(orphan)), ['screens.item.content[0].remove: Remove goes back to the screen listing the records: give the screen its "parent".', `screens.item.parent: ${NO_PARENT}`]);
  assert.deepEqual(messages(withItem(page({ fields: [] }))), [`screens.item.content[0].fields: lists what the page shows, each a field's name, { "field", "label"?, "icon"? }, or { "value": "=row.…", "label", "icon"? }.`]);
});

test("the Builder's tick as a row button over a script's rows is refused for a records piece's tick; a records piece over a script counts as that script's screen", () => {
  const button = { type: "list", rows: "=data.due", title: "=row.name", trailing: { button: { label: "Watered", icon: "done", do: run("done"), undo: run("undone") } }, empty: "None." };
  const free = app([button], { due: { script: "due", input: {} } });
  assert.deepEqual(messages(free, { scripts: SCRIPTS, before: null }), [
    `${at}.trailing.button: does something to each row that Undo takes back: that's ticking it off, a checkbox, never a button (D-177). Show these rows with a records piece over the script's rows and its tick: { "type": "records", "kind": "list", "from": "<the table its rows are records of>", "rows": { "script": "…", "input": { … } }, "title": "…", "tick": { "checked": "=row.<done today, true or false>", "do": [{"runScript":{"script":"done","input":{"id":"=row.id"}}}], "undo": [{"runScript":{"script":"undone","input":{"id":"=row.id"}}}] }, "empty": "…" }.`
  ]);
  assert.deepEqual(checkApp(free, tables, { scripts: SCRIPTS }).map((error) => error.path), [], "a template keeps its own");
  // Two main screens, one a records piece over the script, the other a free list of the same script's rows: one too many.
  const due = piece({ rows: { script: "due" }, tick: { checked: "=row.today == true", do: run("done"), undo: run("undone") } });
  const two = { ...app([due]), navigation: { items: [{ screen: "list", label: "Plants", icon: "check" }, { screen: "today", label: "Due", icon: "box" }] }, screens: { ...app([due]).screens, today: { data: { due: { script: "due", input: { only: "today" } } }, content: [{ type: "list", rows: "=data.due", title: "=row.name", empty: "None." }] } } };
  assert.deepEqual(messages(two, { scripts: SCRIPTS, before: null }), [
    "screens.today: shows the script due again, as the main screen list does: one main screen shows them, a second view of the same records (what's due, the same grouped another way) is that screen's supporting pane ({ \"type\": \"supporting\", ... }) or its headings (\"groupBy\"), never a second main screen in the navigation."
  ]);
});

test("a record page's own actions go in its top bar before Edit and Remove, their steps on the shown record", () => {
  const actions = [{ label: "Watered", icon: "done", do: [{ update: { record: "=row", set: { done: true } } }], showIf: "=row.done != true" }];
  const screen = (extra) => ({ ...app([]).screens.item, content: [{ type: "record", from: "items", name: "item", fields: ["aisle"], remove: true, ...extra }] });
  const definition = (extra) => withItem(screen(extra));
  assert.deepEqual(messages(definition({ actions })), []);
  const bar = expandApp(definition({ actions }), tables).screens.item.content.find((part) => part.type === "actions").content;
  assert.deepEqual(bar.map((button) => button.label), ["Watered", "Edit", "Remove"]);
  assert.deepEqual([bar[0].do, bar[0].showIf], [[{ update: { record: "=data.item", set: { done: true } } }], "=data.item.done != true"]);
  assert.deepEqual(toIds(definition({ actions }), tables).errors, []);
  assert.deepEqual(messages(definition({ actions: [{ label: "Watered", icon: "done" }] })), [
    'screens.item.content[0].actions: is the record\'s own actions in the top bar, at most 4, each { "label": "Watered", "icon": "done", "do": [steps], "showIf"?: "=row.…", "confirm"?: "Mark it watered?", "undo"?: [steps] }: what a person does to this record (Edit and Remove come by themselves).'
  ]);
});

// A record's page takes 4 actions of its own (UX pass): with Edit and Remove, the bar's 6 (MOST_BAR_ACTIONS); a 5th is refused.
test("a record page takes 4 actions of its own in its bar, never 5", () => {
  const step = (label) => ({ label, icon: "done", do: [{ update: { record: "=row", set: { done: true } } }] });
  const screen = (actions) => ({ ...app([]).screens.item, content: [{ type: "record", from: "items", name: "item", fields: ["aisle"], remove: true, actions }] });
  const definition = (actions) => withItem(screen(actions));
  const four = ["Paid", "Packed", "Shipped", "Delivered"].map(step);
  assert.deepEqual(messages(definition(four)), []);
  assert.deepEqual(expandApp(definition(four), tables).screens.item.content.find((part) => part.type === "actions").content.map((button) => button.label), ["Paid", "Packed", "Shipped", "Delivered", "Edit", "Remove"]);
  assert.deepEqual(messages(definition([...four, step("Lost")])), [
    'screens.item.content[0].actions: is the record\'s own actions in the top bar, at most 4, each { "label": "Watered", "icon": "done", "do": [steps], "showIf"?: "=row.…", "confirm"?: "Mark it watered?", "undo"?: [steps] }: what a person does to this record (Edit and Remove come by themselves).',
    "screens.item.content[2].content: a top app bar holds at most 6 actions: two show as icons, the rest in its overflow menu."
  ]);
});

// A record's page may show only its head, focal value, chips and notices: with no rows of fields, it has no grid.
test("a record piece without fields shows its record without a grid", () => {
  const item = { ...app([]).screens.item, content: [{ type: "record", from: "items", name: "item", focus: { value: "=row.qty", label: "Left" } }] };
  const definition = withItem(item);
  assert.deepEqual(messages(definition), []);
  const parts = expandApp(definition, tables).screens.item.content.map((part) => part.type);
  assert.deepEqual(parts, ["header", "focus"]);
});

test("a piece's filter that can't run in the database is named at the piece's own where", () => {
  const worked = { ...tables[0], fields: [...tables[0].fields, field("f_low", "low", "yesno", { formula: "=qty < 1.0" })] };
  assert.deepEqual(messages(app([piece({ where: "=low" })]), undefined, [worked]), [
    `${at}.where: "low" is a calculated field, and a filter runs in the database, where it isn't stored, so it can't use it yet.`
  ]);
});

test("a section title, and a records piece's label, may carry an icon on a tonal tile; an unknown icon is refused", () => {
  assert.deepEqual(messages(app([piece(), { type: "text", value: "Coming up", size: "title", icon: "calendar" }, piece({ label: "Plants", icon: "check", add: false })])), []);
  const shown = expandApp(app([piece({ label: "Plants", icon: "check" })]), tables).screens.list.content[0];
  assert.deepEqual(shown, { type: "text", value: "Plants", size: "title", icon: "check" });
  assert.deepEqual(messages(app([piece(), { type: "text", value: "Coming up", size: "title", icon: "rocket" }])), [
    "screens.list.content[1].icon: must be an icon the app-building guide names: a part icon (such as add, edit or done) or an app icon (such as delete, dinnerDining or kitchen)."
  ]);
});

test("a records piece on a record's page adds records already linked to it (preset), and a record piece's chip shows only when it should", () => {
  const linked = [...tables, { id: "t_notes", key: "notes", label: "Notes", obsolete: false, fields: [field("n_text", "text", "text", { required: true }), field("n_item", "item", "link", { target: "t_items" })] }];
  const page = { ...app([]).screens.item, content: [
    { type: "record", from: "items", name: "item", fields: ["aisle"], chips: [{ value: "Out", tone: "danger", showIf: "=row.qty < 1.0" }] },
    { type: "records", kind: "list", from: "notes", where: "=item == params.id", preset: { item: "=params.id" }, name: "note", title: "=row.text", label: "Notes", icon: "notes", open: false, empty: "No notes." }
  ] };
  const definition = withItem(page);
  assert.deepEqual(messages(definition, undefined, linked), []);
  const shown = expandApp(definition, linked).screens.item.content;
  const add = shown.find((part) => part.type === "dialog" && part.key === "add_notes").content[0];
  assert.deepEqual([add.fields, add.buttons[0].do[0].create.preset], [["text"], { item: "=params.id" }], "the link isn't asked for, it's given");
  assert.equal(shown.find((part) => part.type === "row").content[0].showIf, "=data.item.qty < 1.0");
  assert.deepEqual(toIds(definition, linked).errors, []);
  const wrong = { ...definition, screens: { ...definition.screens, item: { ...page, content: [page.content[0], { ...page.content[1], preset: { iten: "=params.id" } }] } } };
  assert.deepEqual(messages(wrong, undefined, linked), [
    'screens.item.content[1].preset.iten: notes has no field "iten". Did you mean "item"?',
    'screens.item.content[1].preset: is what every record added here is given, by field: { "<link field>": "=params.id" } on a record\'s page, so a new one belongs to it.'
  ]);
});

test("a list row's status chip: its words and tone from the row, refused at the piece when wrong", () => {
  const chip = { value: "=row.done ? \"Done\" : \"Open\"", tone: "=row.done ? \"success\" : \"warning\"" };
  assert.deepEqual(messages(app([piece({ chip })])), []);
  assert.deepEqual(expandApp(app([piece({ chip })]), tables).screens.list.content[0].trailing, { chip });
  assert.deepEqual(messages(app([piece({ chip: { ...chip, tone: "scarlet" } })])), [`${at}.chip.tone: is one of success, neutral, warning, danger, primary, red, orange, amber, yellow, green, teal, blue, indigo, purple, pink, brown, grey, gray, or a formula of the row giving one.`]);
  assert.deepEqual(messages(app([piece({ chip: { value: "=row.dnoe" } })])), [`${at}.chip.value: items has no field "dnoe". Did you mean "done"?`]);
  assert.deepEqual(toIds(app([piece({ chip })]), tables).errors, []);
});

test("a list piece's avatar and chip may take a named colour from the row", () => {
  assert.deepEqual(messages(app([piece({ colour: "=row.aisle", chip: { value: "=row.aisle", tone: "orange" } })])), []);
  assert.equal(expandApp(app([piece({ colour: "=row.aisle" })]), tables).screens.list.content[0].colour, "=row.aisle");
  assert.deepEqual(messages(app([piece({ colour: "chartreuse" })])), [`${at}.colour: is the avatar's colour: one of red, orange, amber, yellow, green, teal, blue, indigo, purple, pink, brown, grey, gray, or a formula of the row giving one, such as "=row.colour".`]);
});

// A calendar, board or timeline adds as a list does (the Builder's guide: "button", the default), so an app shown as a
// calendar can be given its first record; "add": false keeps one that only shows (the quality pass).
test("a calendar, board or timeline piece adds with its floating button and form, unless add is false", () => {
  const partsIn = (nodes) => (nodes || []).flatMap((node) => [node, ...partsIn(node.content)]);
  for (const extra of [{ kind: "calendar", date: "bought_on" }, { kind: "board", column: "status" }, { kind: "timeline", start: "bought_on", end: "bought_on" }]) {
    const shown = (more) => partsIn(expandApp(app([piece({ ...extra, preset: { aisle: "Fruit" }, fields: ["name", "bought_on"], ...more })]), tables).screens.list.content);
    const fab = shown({}).find((part) => part.type === "fab");
    assert.equal(fab?.label, "Add an item", extra.kind);
    const form = shown({}).find((part) => part.type === "form" && part.table === "items");
    assert.deepEqual([form?.fields, JSON.stringify(form?.buttons?.[0]?.do?.[0])], [["name", "bought_on"], '{"create":{"table":"items","values":"=form.values","preset":{"aisle":"Fruit"}}}'], extra.kind);
    assert.equal(shown({ add: false }).some((part) => part.type === "fab"), false, `${extra.kind}, add false`);
    assert.deepEqual(messages(app([piece({ ...extra, preset: { aisle: "Fruit" }, fields: ["name", "bought_on"] })])), [], extra.kind);
  }
});

// The Calendar app's Week (D-214): a records calendar shows one week when it says so, and only a month or a week.
test("a records calendar shows a week when its span says so", () => {
  const week = piece({ kind: "calendar", date: "bought_on", span: "week" });
  const [part] = expandApp(app([week]), tables).screens.list.content.filter((entry) => entry.type === "calendar");
  assert.equal(part.span, "week");
  assert.deepEqual(messages(app([week])), []);
  assert.deepEqual(messages(app([piece({ kind: "calendar", date: "bought_on", span: "day" })])), [`${at}.span: is month or week.`]);
});

test("a piece's add button says a or an as the name sounds: a unit, a user, a euro, an hour, an item", () => {
  const label = (name) => expandApp(app([piece({ name })]), tables).screens.list.content.find((part) => part.type === "fab").label;
  assert.deepEqual(
    ["unit", "user", "euro note", "one-off cost", "hour", "item", "umbrella", "plant", "uniform"].map(label),
    ["Add a unit", "Add a user", "Add a euro note", "Add a one-off cost", "Add an hour", "Add an item", "Add an umbrella", "Add a plant", "Add a uniform"]
  );
});
