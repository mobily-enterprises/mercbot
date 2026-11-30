import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { checkStyle } from "../../packages/apps/src/server/appStyle.js";

// The Material 3 rules the save check holds every app to, beyond D-167's and D-170's (D-170, amended): what a part is
// for, one main action a screen, the search bar for search only, and the platform's own layout left to the platform.
// Each refusal says what to do instead.
const field = (id, key, type, options = {}) => ({ id, key, label: key, type, options, obsolete: false });
const tables = [{ id: "t_items", key: "items", label: "Items", obsolete: false, fields: [field("f_name", "name", "text", { required: true }), field("f_qty", "qty", "number"), field("f_aisle", "aisle", "text"), field("f_price", "price", "money"), field("f_bought", "bought_on", "date"), field("f_done", "done", "yesno")] }];
const open = [{ go: { screen: "item", params: { id: "=row.id" } } }];
const app = (content, { publicList = false, state = null } = {}) => ({
  home: "list",
  navigation: { items: [{ screen: "list", label: "List", icon: "check" }] },
  screens: {
    list: { ...(publicList ? { public: true } : {}), ...(state ? { state } : {}), data: { all: { from: "items" } }, content },
    item: { ...(publicList ? { public: true } : {}), params: { id: { type: "string" } }, title: "=data.item.name", parent: "list", data: { item: { record: "items", id: "=params.id" } }, content: [{ type: "field", label: "Quantity", value: "=data.item.qty" }] }
  },
  ...(publicList ? { public: { home: "list", tables: { items: { can: ["list", "get"], rows: "all", read: ["name", "qty"] } } } } : {})
});
const messages = (definition) => checkApp(definition, tables).map((error) => `${error.path}: ${error.message}`);
const table = (columns, extra = {}) => ({ type: "table", rows: "=data.all", columns, onRowClick: open, empty: "No items yet.", ...extra });

test("a one-column table whose rows open a record is refused, steering to a list", () => {
  assert.deepEqual(messages(app([table([{ label: "Name", value: "=row.name" }])])), [
    'screens.list.content[0]: a table compares columns side by side (figures, dates, money); one column of things to open is a list (Material 3): { "type": "list", "rows": "=data.all", "title": "=row.name", "onOpen": [its onRowClick steps] }.'
  ]);
});

test("a table of several columns with a figure, one with its search, or one on a public screen still opens its rows", () => {
  assert.deepEqual(messages(app([table([{ label: "Name", value: "=row.name" }, { label: "Aisle", value: "=row.aisle" }, { label: "Quantity", value: "=row.qty" }])])), []);
  assert.deepEqual(messages(app([table([{ label: "Name", value: "=row.name" }], { search: "Find an item" })])), []);
  assert.deepEqual(messages(app([table([{ label: "Name", value: "=row.name" }])], { publicList: true })), []);
});

test("a FAB beside a primary button outside a form is refused: the FAB is the screen's one main action", () => {
  const fab = { type: "fab", label: "Add an item", icon: "add", do: [{ openDialog: "add" }] };
  const dialog = { type: "dialog", key: "add", content: [{ type: "text", value: "Add" }] };
  assert.deepEqual(messages(app([{ type: "button", label: "Share", emphasis: "primary", do: [{ notify: "Shared" }] }, fab, dialog])), [
    'screens.list.content[0].emphasis: the screen\'s FAB is its one main action (Material 3): leave emphasis out here, or make it "subtle".'
  ]);
  assert.deepEqual(messages(app([{ type: "button", label: "Share", emphasis: "subtle", do: [{ notify: "Shared" }] }, fab, dialog])), []);
  // A form's own Save is the form's main action, in its dialog or on its page.
  const form = { type: "form", table: "items", fields: ["name"], buttons: [{ type: "button", label: "Add", emphasis: "primary", do: [{ create: { table: "items", values: "=form.values" } }] }] };
  assert.deepEqual(messages(app([fab, { ...dialog, content: [form] }])), []);
});

test("a quick add with the search icon is refused: the search bar is for search only", () => {
  const add = { type: "input", label: "Add an item", icon: "search", onEnter: [{ create: { table: "items", values: { name: "=input.value" } } }] };
  assert.deepEqual(messages(app([add])), [
    'screens.list.content[0].icon: an input that adds on Enter is a text field with the "add" icon; the search bar (icon "search") is only for finding things.'
  ]);
  assert.deepEqual(messages(app([{ ...add, icon: "add" }])), []);
});

test("an app's style that sets the frame's width, margins or padding is refused, saying the platform lays screens out", () => {
  const refused = (css) => checkStyle(css).errors.map((error) => `${error.path}: ${error.message}`);
  const LAYOUT = "the platform lays out an app's screens (its width, its panes and 16 px margins on a phone, 24 px wider), so an app's style never sets them: leave it out, and style what's inside a part instead.";
  assert.deepEqual(refused(".app-frame__main {\n  max-width: 760px;\n}"), [`style (line 2): ".app-frame__main { max-width }": ${LAYOUT}`]);
  assert.deepEqual(refused(":root { padding: 0 24px; background: rgb(var(--v-theme-surface)) }"), [`style (line 1): ":root { padding }": ${LAYOUT}`]);
  assert.deepEqual(refused("body .app-pane { margin-inline: 8px }"), [`style (line 1): "body .app-pane { margin-inline }": ${LAYOUT}`]);
  // Inside a part, and the frame's other properties, are the app's own.
  assert.deepEqual(refused(".x-card > * { padding: 16px; max-width: 70ch } .app-frame__main { font-family: Georgia, serif } :root { background: rgb(var(--v-theme-surface)) }"), []);
});

test("a destination's icon may be a box, a shop or a tag, so each Settings screen has its own", () => {
  const definition = app([{ type: "text", value: "List" }]);
  for (const [key, icon] of [["things", "box"], ["shops", "shop"], ["units", "tag"]]) {
    definition.screens[key] = { content: [{ type: "text", value: key }] };
    definition.navigation.items.push({ screen: key, label: key, icon, settings: true });
  }
  assert.deepEqual(messages(definition), []);
});

// Helper text and suffixes (D-170 amended, Material 3's text field): an example goes in a field's hint, under it, and a
// unit in its suffix, after the value; a label names the field. The save check takes both on a form's field and on an
// input, plain words, and refuses an example or a unit written into a label, saying where each goes.
const addDialog = (fields) => [
  { type: "fab", label: "Add an item", icon: "add", do: [{ openDialog: "add" }] },
  { type: "dialog", key: "add", title: "Add an item", content: [{ type: "form", table: "items", fields, buttons: [{ type: "button", label: "Add", emphasis: "primary", do: [{ create: { table: "items", values: "=form.values" } }] }] }] }
];
const quickAdd = (extra) => ({ type: "input", label: "Add to the list", icon: "add", onEnter: [{ create: { table: "items", values: { name: "=input.value" } } }], ...extra });

test("a form's field and an input take a hint and a suffix in plain words", () => {
  assert.deepEqual(messages(app(addDialog(["name", { field: "qty", label: "Distance to the tills", hint: "From the shop's door", suffix: "m" }]))), []);
  assert.deepEqual(messages(app([quickAdd({ hint: 'Like "2 milk" or "milk x2"' })])), []);
  assert.deepEqual(messages(app([{ type: "input", bind: "state.limit", label: "Most", inputType: "number", suffix: "days" }], { state: { limit: { type: "double", default: 0 } } })), []);
});

test("a hint or a suffix that isn't plain words of its length is refused", () => {
  assert.deepEqual(messages(app(addDialog([{ field: "qty", hint: "=row.name", suffix: "metres to the tills" }]))), [
    "screens.list.content[1].content[0].fields[0].hint: is the helper text under the field, an example or what to type: plain words, 1 to 120 characters.",
    "screens.list.content[1].content[0].fields[0].suffix: is the unit after the value (\"m\", \"days\", \"kg\"): plain words, 1 to 12 characters."
  ]);
  assert.deepEqual(messages(app([quickAdd({ suffix: "" })])), [
    "screens.list.content[0].suffix: is the unit after the value (\"m\", \"days\", \"kg\"): plain words, 1 to 12 characters."
  ]);
});

test("a search bar takes no hint or suffix: its label says what it finds", () => {
  assert.deepEqual(messages(app([{ type: "input", bind: "state.search", label: "Find an item", icon: "search", hint: "Type a name" }], { state: { search: { type: "string", default: "" } } })), [
    "screens.list.content[0].hint: a search bar has no helper text or suffix (Material 3): its label says what it finds."
  ]);
});

test("an example or a unit written into a label is refused, saying it goes in the hint or the suffix", () => {
  const WORDS = 'a label names the field in a few words (Material 3): put an example in its "hint" and a unit in its "suffix", e.g. { "label": "Distance to the tills", "suffix": "m" }.';
  assert.deepEqual(messages(app([quickAdd({ label: 'Add to the list, like "2 milk"' })])), [`screens.list.content[0].label: ${WORDS}`]);
  assert.deepEqual(messages(app(addDialog([{ field: "qty", label: "Choice (1 first)" }, { field: "name", label: "Note, e.g. organic" }]))), [
    `screens.list.content[1].content[0].fields[0].label: ${WORDS}`,
    `screens.list.content[1].content[0].fields[1].label: ${WORDS}`
  ]);
  // Saying a field may be left empty is a label's own.
  assert.deepEqual(messages(app(addDialog([{ field: "qty", label: "Quantity (optional)" }]))), []);
});

test("the app guide says each field's hint and suffix, and that a long list shows more", async () => {
  const { appGuide } = await import("../../packages/apps/src/shared/appGuide.js");
  const definition = app([quickAdd({ hint: 'Like "2 milk"' }), { type: "list", rows: "=data.all", title: "=row.name" }, ...addDialog(["name", { field: "qty", label: "Distance to the tills", hint: "From the door", suffix: "m" }])]);
  const guide = appGuide({ name: "Shop", definition, tables });
  assert.ok(guide.includes('- quick-add box Add to the list, its hint: Like "2 milk"\n'), guide);
  assert.ok(guide.includes("form adding to items: (name), Distance to the tills (qty, in m, its hint: From the door)\n"), guide);
  assert.ok(guide.includes("- list of =data.all, each item =row.name, a page at a time with Show more at its end\n"), guide);
});

// The Builder's skill teaches hints and suffixes by example, and a model copies them as written.
test("the hint and suffix fields the Builder's skill shows pass the save check as written", async () => {
  const { readFile } = await import("node:fs/promises");
  const skill = await readFile(new URL("../../packages/bots/skills/building-apps.md", import.meta.url), "utf8");
  const words = skill.split("\n").find((line) => line.startsWith("Words: ")) || "";
  const entries = [...words.matchAll(/\{ "field": [^}]*\}/gu)].map(([entry]) => JSON.parse(entry));
  assert.deepEqual(entries.map((entry) => [entry.field, entry.hint ?? null, entry.suffix ?? null]), [["distance", null, "m"], ["preference", "1 is your first choice", null]]);
  const own = [{ id: "t_places", key: "places", label: "Places", obsolete: false, fields: [field("p_distance", "distance", "number"), field("p_preference", "preference", "number")] }];
  const form = { type: "form", table: "places", fields: entries, buttons: [{ type: "button", label: "Add", emphasis: "primary", do: [{ create: { table: "places", values: "=form.values" } }] }] };
  const definition = { home: "list", navigation: { items: [{ screen: "list", label: "List", icon: "check" }] }, screens: { list: { content: [{ type: "fab", label: "Add a place", icon: "add", do: [{ openDialog: "add" }] }, { type: "dialog", key: "add", title: "Add a place", content: [form] }] } } };
  assert.deepEqual(checkApp(definition, own).map((error) => `${error.path}: ${error.message}`), []);
  assert.ok(skill.includes('"hint": "Like \\"2 milk\\""') && skill.includes("Show more"), "the quick add's hint and a long list's Show more");
});

// Save-check rails a cheap model needs (D-173, the Builder on DeepSeek V4.1 Flash building "Pantry List", 30 Nov): it made
// every screen a table with a "Got it" button, a headline repeating the screen's name, seven navigation items with
// labels such as "Where things are" and "Going shopping", navigation "style": "rail", and lists with no empty words.
// Each refusal says what to do instead.
const TABLE_AS_LIST = 'a table compares figures side by side (amounts, dates, counts): three columns at least, a figure among them, and two when its rows have buttons or a swipe. Things to tick or open are a list (Material 3): the item\'s "title" and its "supporting" line, a "leading" checkbox to tick it, "onOpen" to open it, a row\'s button as its "trailing" button: ';
const gotIt = { type: "button", label: "Got it", icon: "done", do: [{ update: { record: "=row", set: { done: true } } }] };

test("a table of things to tick off or open, without the figures a table compares, is refused, steering to a list", () => {
  const ticked = table([{ label: "Item", value: "=row.name" }, { label: "How many", value: "=row.qty" }, { label: "Aisle", value: "=row.aisle" }], { onRowClick: undefined, rowActions: [gotIt] });
  assert.deepEqual(messages(app([ticked])), [
    `screens.list.content[0]: ${TABLE_AS_LIST}{ "type": "list", "rows": "=data.all", "title": "=row.name", "supporting": "=row.qty", "trailing": { "button": { "label": "Got it", "icon": "done", "do": [its steps] } }, "empty": "No items yet." }.`
  ]);
  const opened = table([{ label: "Item", value: "=row.name" }, { label: "Aisle", value: "=row.aisle" }]);
  assert.deepEqual(messages(app([opened])), [
    `screens.list.content[0]: ${TABLE_AS_LIST}{ "type": "list", "rows": "=data.all", "title": "=row.name", "supporting": "=row.aisle", "onOpen": [its onRowClick steps], "empty": "No items yet." }.`
  ]);
  const swiped = table([{ label: "Item", value: "=row.name" }, { label: "Aisle", value: "=row.aisle" }, { label: "Done", value: "=row.done", display: "chip" }], {
    onRowClick: undefined,
    swipe: { label: "Remove", icon: "close", do: [{ update: { record: "=row", set: { done: true } } }] }
  });
  assert.deepEqual(messages(app([swiped])), [
    `screens.list.content[0]: ${TABLE_AS_LIST}{ "type": "list", "rows": "=data.all", "title": "=row.name", "supporting": "=row.aisle", "swipe": its swipe, "empty": "No items yet." }.`
  ]);
});

test("a table of figures keeps its taps, its row buttons and its swipe, and a table nobody acts on is a table", () => {
  const figures = [{ label: "Item", value: "=row.name" }, { label: "Price", value: "=row.price" }, { label: "Bought", value: "=row.bought_on" }];
  assert.deepEqual(messages(app([table(figures, { rowActions: [gotIt] })])), []);
  assert.deepEqual(messages(app([table([{ label: "Item", value: "=row.name" }, { label: "Total", value: "=row.qty * row.price" }, { label: "Spent", value: "=formatMoney(row.price)" }], { swipe: { label: "Remove", do: [{ update: { record: "=row", set: { done: true } } }] } })])), []);
  assert.deepEqual(messages(app([table([{ label: "Item", value: "=row.name" }], { onRowClick: undefined })])), []);
});

const destination = (screen, label, icon, settings = false) => ({ screen, label, icon, ...(settings ? { settings: true } : {}) });
const withNavigation = (items) => {
  const definition = app([{ type: "text", value: "List" }]);
  for (const item of items) definition.screens[item.screen] ??= { content: [{ type: "text", value: item.label }] };
  definition.navigation = { items };
  return definition;
};

test("more than five everyday destinations are refused, pointing to the app's Settings page", () => {
  const icons = ["check", "kitchen", "hourglass", "cart", "box", "shop", "tag"];
  const seven = ["list", "kitchen", "running", "going", "items", "shops", "aisles"].map((screen, index) => destination(screen, screen, icons[index]));
  assert.deepEqual(messages(withNavigation(seven)), [
    'navigation.items: an app\'s navigation holds at most 5 everyday destinations (a phone\'s bar has room for five), and this has 7: mark the screens set up once, such as shops, units or categories, "settings": true, and the platform lists them on the app\'s Settings page.'
  ]);
  const settled = seven.map((item, index) => (index >= 4 ? { ...item, settings: true } : item));
  assert.deepEqual(messages(withNavigation(settled)), []);
});

test("an everyday destination's label is one or two short words, at most 12 characters", () => {
  const items = [destination("list", "List", "check"), destination("going", "Going shopping", "cart"), destination("aisles", "Where things are kept", "tag", true)];
  assert.deepEqual(messages(withNavigation(items)), [
    'navigation.items[1].label: is the destination\'s name under its icon in the navigation bar and rail: one or two short words, at most 12 characters, such as "Shop run" (the screen\'s "title" can say more).'
  ]);
});

const SCREEN_HEADING = 'the top app bar names the screen, so a heading never starts it (Material 3): give the screen a "title" (words, or a formula such as "=data.item.name"), which the bar shows, and remove this text. A main screen is named by its navigation item, and a list\'s headings are its groupBy.';

test("a headline or title starting a screen is refused: the screen's title is the bar's", () => {
  const listed = { type: "list", rows: "=data.all", title: "=row.name", empty: "No items yet." };
  for (const size of ["headline", "title"]) {
    assert.deepEqual(messages(app([{ type: "text", value: "Your items", size }, listed])), [`screens.list.content[0]: ${SCREEN_HEADING}`], size);
  }
  const record = app([listed]);
  record.screens.item.content.unshift({ type: "text", value: "=data.item.name", size: "headline" });
  assert.deepEqual(messages(record), [`screens.item.content[0]: ${SCREEN_HEADING}`]);
  // Words that explain the screen, a section title after its first part, and a visitor's page (shown without the bar).
  assert.deepEqual(messages(app([{ type: "text", value: "Tick what you've bought.", size: "body" }, listed])), []);
  assert.deepEqual(messages(app([listed, { type: "text", value: "Running low", size: "title" }])), []);
  assert.deepEqual(messages(app([{ type: "text", value: "Our menu", size: "headline" }, { type: "table", rows: "=data.all", columns: [{ label: "Item", value: "=row.name" }], empty: "Nothing yet." }], { publicList: true })), []);
});

test("a list and a table say something when empty: their empty words are needed", () => {
  assert.deepEqual(messages(app([{ type: "list", rows: "=data.all", title: "=row.name" }])), [
    'screens.list.content[0].empty: is what the list says when it has nothing, under the platform\'s icon: give it "empty", a sentence saying what would be here and how to add it, such as "No shops yet: add the shops you go to."'
  ]);
  assert.deepEqual(messages(app([{ type: "table", rows: "=data.all", columns: [{ label: "Item", value: "=row.name" }] }])), [
    'screens.list.content[0].empty: is what the table says when it has nothing, under the platform\'s icon: give it "empty", a sentence saying what would be here and how to add it, such as "No shops yet: add the shops you go to."'
  ]);
});
