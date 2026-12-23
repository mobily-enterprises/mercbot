import assert from "node:assert/strict";
import test from "node:test";
import { checkApp, checkView } from "../../packages/apps/src/shared/check.js";
import { field } from "../support/appFields.mjs";

// The save check's refusals (D-35) that no other file names in words: its limits, its public sign-in, its queries,
// steps and parts, a view's shape, a records piece and a record page (D-177), line items (D-140), a list's menu and
// avatar colour (D-167), an app's computer (D-146) and its named formulas (D-78). Each is said at its exact place in
// the words the Builder reads, and is the only thing said of the definition.
const tables = [
  { id: "t_deals", key: "deals", label: "Deals", obsolete: false, fields: [field("f_title", "title", "text"), field("f_stage", "stage", "choice", { choices: ["New", "Won"] }), field("f_amount", "amount", "money")] },
  { id: "t_items", key: "items", label: "Items", obsolete: false, fields: [field("f_name", "name", "text", { required: true }), field("f_qty", "qty", "number"), field("f_aisle", "aisle", "text")] },
  { id: "t_inv", key: "invoices", label: "Invoices", obsolete: false, fields: [field("f_no", "number", "text")] },
  { id: "t_lines", key: "invoice_lines", label: "Invoice lines", obsolete: false, fields: [field("f_item", "item", "text"), field("f_of", "invoice", "link", { target: "t_inv" })] }
];
const problems = (definition, options) => checkApp(definition, tables, options).map((error) => [error.path, error.message]);
const text = { type: "text", value: "Hi" };
/** An app of one screen, `a`. */
const one = (screen, extra = {}) => ({ home: "a", screens: { a: screen }, ...extra });
/** `count` screens, the first at the top and the rest under it. */
const screensOf = (count) => Object.fromEntries(Array.from({ length: count }, (_, index) => [`s${index}`, { ...(index ? { parent: "s0" } : {}), content: [text] }]));
const nested = (depth) => (depth === 1 ? text : { type: "row", content: [nested(depth - 1)] });
const queries = (count) => Object.fromEntries(Array.from({ length: count }, (_, index) => [`q${index}`, { from: "deals" }]));
const button = (step) => ({ type: "button", label: "Go", do: [step] });
const table = (extra = {}) => ({ type: "table", rows: "=data.all", columns: [{ label: "Title", value: "=row.title" }, { label: "Amount", value: "=row.amount" }], empty: "No deals.", ...extra });
const VIEWS = [{ key: "v", id: "a_v", number: 1, params: {}, body: { data: {}, content: [{ type: "spacer" }] } }];
const deep = "screens.a.content[0]" + ".content[0]".repeat(12);

test("the cases' definitions are sound without their one mistake", () => {
  for (const definition of [one({ content: [text] }), { home: "s0", screens: screensOf(40) }, one({ content: Array.from({ length: 400 }, () => text) }), one({ content: [nested(12)] }), one({ data: queries(12), content: [text] })]) {
    assert.deepEqual(problems(definition), []);
  }
  assert.deepEqual(problems(one({ data: { all: { from: "deals" } }, content: [table()] })), []);
  assert.deepEqual(problems(one({ content: [{ type: "form", table: "deals", fields: ["title"], buttons: [] }] })), []);
});

const REFUSALS = [
  ["more than 40 screens is refused", { home: "s0", screens: screensOf(41) }, "screens", "At most 40 screens."],
  ["more than 400 parts on a screen is refused at the screen", one({ content: Array.from({ length: 401 }, () => text) }), "screens.a", "At most 400 parts per screen."],
  ["parts nested more than 12 deep are refused at the 13th", one({ content: [nested(13)] }), deep, "Parts nest at most 12 deep."],
  ["more than 12 queries on a screen is refused", one({ data: queries(13), content: [text] }), "screens.a.data", "At most 12 queries per screen."],
  ["a screen key that isn't a–z, 0–9, _ and - is refused", { home: "a", screens: { a: { content: [text] }, Bad: { parent: "a", content: [text] } } }, "screens.Bad", "Screen names use a–z, 0–9, _ and -, starting with a letter."],
  ["a public sign-in other than none or required is refused", one({ public: true, content: [text] }, { public: { home: "a", signIn: "maybe" } }), "public.signIn", "must be none or required."],
  ["a sign-in method that isn't one Mercbot has is refused, listing them", one({ public: true, content: [text] }, { public: { home: "a", signIn: "required", signInWith: ["fax"] } }), "public.signInWith", "lists one or more of: code, link, google, microsoft, github."],
  ["sign-in methods without a required sign-in are refused", one({ public: true, content: [text] }, { public: { home: "a", signInWith: ["code"] } }), "public.signInWith", "only applies when signIn is required."],
  ["a public app with no public screen is refused", one({ content: [text] }, { public: { home: "a" } }), "public", 'no screen is public; mark one with "public": true.'],
  ["a script query with another setting is refused at that setting", one({ data: { q: { script: "x", sort: "title" } }, content: [text] }), "screens.a.data.q.sort", "a script query has only script and input."],
  ["a query with neither record nor from is refused", one({ data: { q: { where: "=true" } }, content: [text] }), "screens.a.data.q", "needs exactly one of record or from."],
  ["a single-record query without an id formula is refused", one({ data: { q: { record: "deals" } }, content: [text] }), "screens.a.data.q.id", 'a single-record query needs an id formula, e.g. "=params.id".'],
  ["a totals query with both sum and avg is refused", one({ data: { q: { from: "deals", groupBy: "stage", sum: "amount", avg: "amount" } }, content: [text] }), "screens.a.data.q", "use sum or avg, not both."],
  ["opening a dialog the screen doesn't have is refused", one({ content: [button({ openDialog: "x" })] }), "screens.a.content[0].do[0].openDialog", 'there is no dialog "x" on this screen.'],
  ["setting a screen value the screen doesn't have is refused, listing its values", one({ state: { search: { type: "string" } }, content: [button({ set: { state: "picked", value: '="1"' } })] }), "screens.a.content[0].do[0].set.state", "must name one of this screen's state values: search."],
  ["a bot's task that isn't a formula is refused", one({ content: [button({ askBot: { bot: "Otto", task: "Look it up" } })] }), "screens.a.content[0].do[0].askBot.task", 'must be a formula giving the task in words, like ="Look up " + row.name.'],
  ["runScript with another setting is refused at that setting", one({ content: [button({ runScript: { script: "x", then: [] } })] }), "screens.a.content[0].do[0].runScript.then", "runScript has only script and input."],
  ["going to a view's copy on its own is refused", { home: "a", screens: { a: { content: [button({ go: { screen: "b" } })] }, b: { copiedFrom: { view: "v", version: 1 }, content: [{ type: "spacer" }] } } }, "screens.a.content[0].do[0].go.screen", "a copy of a view shows inside a screen, not on its own."],
  ["a part's value that is an object is refused", one({ content: [{ type: "text", value: { words: "Hi" } }] }), "screens.a.content[0].value", "must be words, a number, or a formula."],
  ["a grid of 5 columns is refused", one({ content: [{ type: "grid", columns: 5, content: [text] }] }), "screens.a.content[0].columns", "must be 1 to 4."],
  ["a grid of 0 columns is refused", one({ content: [{ type: "grid", columns: 0, content: [text] }] }), "screens.a.content[0].columns", "must be 1 to 4."],
  ["a column shown other than as a chip is refused", one({ data: { all: { from: "deals" } }, content: [table({ columns: [{ label: "Title", value: "=row.title", display: "badge" }, { label: "Amount", value: "=row.amount" }] })] }), "screens.a.content[0].columns[0].display", "can only be chip."],
  ["a table's search that is neither true nor words is refused", one({ data: { all: { from: "deals" } }, content: [table({ search: 5 })] }), "screens.a.content[0].search", 'is true, or the search box\'s label such as "Find a contact".'],
  ["a search over a script's rows is refused", one({ data: { all: { script: "ranks" } }, content: [table({ search: true })] }), "screens.a.content[0].search", "only a list of a table's records can be searched."],
  ["a form field's private that isn't true or false is refused", one({ content: [{ type: "form", table: "deals", fields: [{ field: "title", private: "yes" }], buttons: [] }] }), "screens.a.content[0].fields[0].private", "is true to leave the field out of what the app's bot is shown of the screen."],
  ["choices on a field that isn't a link is refused", one({ data: { all: { from: "deals" } }, content: [{ type: "form", table: "deals", fields: [{ field: "title", choices: "=data.all" }], buttons: [] }] }), "screens.a.content[0].fields[0].choices", 'is "=data.<list>", a list query of this screen over the table the link field picks from.'],
  ["a dialog without a key is refused", one({ content: [{ type: "dialog", title: "Hi", content: [text] }] }), "screens.a.content[0].key", "a dialog needs a key, used by openDialog."],
  ["tabs without a tab are refused", one({ content: [{ type: "tabs", tabs: [] }] }), "screens.a.content[0].tabs", "needs at least one tab."],
  ["a view in a form is refused", one({ content: [{ type: "form", table: "deals", fields: ["title"], buttons: [{ type: "view", view: "v" }] }] }), "screens.a.content[0].buttons[0]", "a view can't sit in a table row or a form.", { views: VIEWS }],
  ["a view part naming both a view and a screen is refused", one({ content: [{ type: "view", view: "v", screen: "b" }] }), "screens.a.content[0]", "a view part names one view, or one screen copied from a view.", { views: VIEWS }],
  ["a view part's params that aren't an object are refused", one({ content: [{ type: "view", view: "v", params: "x" }] }), "screens.a.content[0].params", 'is an object of values or formulas, e.g. { "customer": "=params.id" }.', { views: VIEWS }],
  ["more than 6 views on a screen is refused at the screen", one({ content: Array.from({ length: 7 }, () => ({ type: "view", view: "v" })) }), "screens.a", "At most 6 views per screen.", { views: VIEWS }]
];
for (const [title, definition, path, message, options] of REFUSALS) {
  test(title, () => {
    assert.deepEqual(problems(definition, options), [[path, message]]);
  });
}

test("a script query that also names a table is refused, and so is the table as a setting", () => {
  assert.deepEqual(problems(one({ data: { q: { script: "x", from: "deals" } }, content: [text] })), [
    ["screens.a.data.q", "a query has one of record, from or script."],
    ["screens.a.data.q.from", "a script query has only script and input."]
  ]);
});

// A view (D-55): its own settings and at least one part, and only the home's tables to read.
const viewProblems = (view) => checkView(view, tables).map((error) => [error.path, error.message]);

test("a view's setting that a view doesn't have is refused, listing a view's", () => {
  assert.deepEqual(viewProblems({ navigation: {}, data: {}, content: [{ type: "spacer" }] }), [["navigation", '"navigation" isn\'t a setting of a view. A view has one screen: params, state, data, content, style.']]);
});

test("a view with no part is refused", () => {
  assert.deepEqual(viewProblems({ data: {}, content: [] }), [["content", "A view needs at least one part."]]);
});

test("a view's query that runs a script is refused", () => {
  assert.deepEqual(viewProblems({ data: { s: { script: "ranks" } }, content: [{ type: "spacer" }] }), [["data.s.script", "a view can't run scripts; it reads the home's tables."]]);
});

// A records piece and a record page (library.js, D-177).
const records = (extra = {}) => ({ type: "records", kind: "list", from: "items", name: "item", title: "=row.name", empty: "Nothing yet.", ...extra });
const listing = (piece) => ({ home: "list", screens: { list: { content: [piece] } } });
/** A list of items and an item's page under it, whose record piece has `extra`, on a screen with `screen`. */
const page = (extra = {}, screen = { params: { id: { type: "string" } } }) => ({
  home: "list",
  screens: { list: { content: [records()] }, item: { parent: "list", ...screen, content: [{ type: "record", from: "items", name: "item", fields: ["aisle"], ...extra }] } }
});
const PIECE = "screens.item.content[0]";

test("the pieces' definitions are sound without their one mistake", () => {
  assert.deepEqual(problems(listing(records())), []);
  assert.deepEqual(problems(page()), []);
});

const PIECE_REFUSALS = [
  ["a record page on a screen not opened with an id is refused", page({}, {}), PIECE, 'a record page shows the record its screen opens with: give the screen "params": { "id": { "type": "string" } }.'],
  ["a record page's setting it doesn't have is refused, listing its settings", page({ colour: "red" }), `${PIECE}.colour`, "isn't a setting of record. Settings: from, name, title, subtitle, image, focus, fields, chips, notices, actions, moves, edit, remove."],
  ["a record page's focus without its label is refused", page({ focus: { value: "=row.qty" } }), `${PIECE}.focus`, 'is the page\'s one focal value: { "value": "=row.left", "label": "Left", "tone": "primary" | "warning" | "danger" | "neutral" or a formula }.'],
  ["a record page's Edit of no fields is refused", page({ edit: [] }), `${PIECE}.edit`, 'is false for no Edit, or the fields its Edit form asks for, each a name or { "field", "label"?, "hint"?, "suffix"? } (by default the table fields the page shows).'],
  ["a record page's Edit that is words is refused", page({ edit: "yes" }), `${PIECE}.edit`, 'is false for no Edit, or the fields its Edit form asks for, each a name or { "field", "label"?, "hint"?, "suffix"? } (by default the table fields the page shows).'],
  ["a record page's notice without its text is refused", page({ notices: [{ title: "Low" }] }), `${PIECE}.notices`, 'is a list, each { "text", "title"?, "tone"?, "showIf"? }.'],
  ["a record page's name that isn't lowercase words is refused", page({ name: "Item" }), `${PIECE}.name`, 'is one record in lowercase words, such as "plant", for its Edit and Remove ("Edit plant", "Remove this plant?").'],
  ["records on a public screen are refused", { home: "list", public: { home: "list" }, screens: { list: { public: true, content: [records()] } } }, "screens.list.content[0]", "records are for the home's people: a public screen can't show them; use a form."],
  ["a quick add whose title isn't a row's field is refused", listing(records({ add: "quick", title: '=row.name + "!"' })), "screens.list.content[0].add", 'a quick add types each record\'s title: its title is "=row.<a text field>".'],
  ["a search whose title isn't a row's field is refused", listing(records({ search: "Find an item", title: '=row.name + "!"' })), "screens.list.content[0].search", 'a search finds records by their title: its title is "=row.<a text field>".']
];
for (const [title, definition, path, message] of PIECE_REFUSALS) {
  test(title, () => {
    assert.deepEqual(problems(definition), [[path, message]]);
  });
}

// Line items (lines.js, D-140).
const lines = (extra = {}) => ({ type: "lines", label: "Lines", record: "=data.invoice", table: "invoice_lines", link: "invoice", columns: [{ label: "Item", value: "=row.item" }], fields: ["item"], ...extra });
const invoice = (part, data = { invoice: { record: "invoices", id: "=params.id" } }) => ({
  home: "invoice",
  screens: { invoice: { params: { id: { type: "string" } }, data, content: [{ type: "text", value: "=data.invoice.number" }, part] } }
});
const LINES = "screens.invoice.content[1]";

test("a lines part's definition is sound without its one mistake", () => {
  assert.deepEqual(problems(invoice(lines())), []);
});

const LINES_REFUSALS = [
  ["line items of a list query rather than one record are refused", invoice(lines({ record: "=data.all" }), { invoice: { record: "invoices", id: "=params.id" }, all: { from: "invoices" } }), `${LINES}.record`, 'must be "=data.<query>" naming one of this screen\'s single-record queries, such as one with "id": "=params.id".'],
  ["line items with no fields to type are refused", invoice(lines({ fields: [] })), `${LINES}.fields`, "lists the fields people type for each line."],
  ["line items without their fields are refused", invoice(lines({ fields: undefined })), `${LINES}.fields`, "lists the fields people type for each line."],
  ["line items' add that isn't true or false is refused", invoice(lines({ add: "yes" })), `${LINES}.add`, "is true or false (whether people add lines here)."]
];
for (const [title, definition, path, message] of LINES_REFUSALS) {
  test(title, () => {
    assert.deepEqual(problems(definition), [[path, message]]);
  });
}

// A list's trailing menu and its avatar's colour (listParts.js, D-167).
const list = (extra) => ({ home: "list", screens: { list: { data: { all: { from: "items" } }, content: [{ type: "list", rows: "=data.all", title: "=row.name", empty: "Nothing yet.", ...extra }] } } });
const menu = (count) => Array.from({ length: count }, (_, index) => ({ label: `Do ${index}`, do: [{ notify: "Done." }] }));
const MENU = 'is a list of 1 to 8 buttons, each { "label", "icon"?, "do" }.';

test("an item's menu of 8 buttons is saved", () => {
  assert.deepEqual(problems(list({ trailing: { menu: menu(8) } })), []);
});

test("an item's menu of 9 buttons is refused", () => {
  assert.deepEqual(problems(list({ trailing: { menu: menu(9) } })), [["screens.list.content[0].trailing.menu", MENU]]);
});

test("an item's menu of no buttons is refused", () => {
  assert.deepEqual(problems(list({ trailing: { menu: [] } })), [["screens.list.content[0].trailing.menu", MENU]]);
});

test("an avatar's colour that is a named colour or a formula is saved", () => {
  assert.deepEqual(problems(list({ leading: { avatar: "=row.name" }, colour: "teal" })), []);
  assert.deepEqual(problems(list({ leading: { avatar: "=row.name" }, colour: "=row.aisle" })), []);
});

test("an avatar's colour that is neither a named colour nor a formula is refused, listing the colours", () => {
  assert.deepEqual(problems(list({ leading: { avatar: "=row.name" }, colour: "chartreuse" })), [[
    "screens.list.content[0].colour",
    'is the avatar\'s colour: one of red, orange, amber, yellow, green, teal, blue, indigo, purple, pink, brown, grey, gray, or a formula of the row giving one, such as "=row.colour".'
  ]]);
});

// An app's computer's own files (computerCheck.js, D-146): at most 30, and 1,000,000 characters in all.
const files = (count) => Object.fromEntries(Array.from({ length: count }, (_, index) => [`f${index}.py`, "x"]));
const computing = (computer) => one({ content: [text] }, { computer });

test("an app's computer with 30 files is saved", () => {
  assert.deepEqual(problems(computing({ files: files(30) })), []);
});

test("an app's computer with 31 files is refused", () => {
  assert.deepEqual(problems(computing({ files: files(31) })), [["computer.files", "at most 30 files."]]);
});

test("an app's computer's files of 1,000,000 characters in all are saved", () => {
  assert.deepEqual(problems(computing({ files: { "a.py": "x".repeat(999999), "b.py": "x" } })), []);
});

test("an app's computer's files of 1,000,001 characters in all are refused", () => {
  assert.deepEqual(problems(computing({ files: { "a.py": "x".repeat(999999), "b.py": "xx" } })), [["computer.files", "at most 1000000 characters in all."]]);
});

// An app's named formulas (namedFormulas.js, D-78).
const formulas = (count) => Object.fromEntries(Array.from({ length: count }, (_, index) => [`f${index}`, { params: ["x"], formula: "=x" }]));

test("30 named formulas are saved", () => {
  assert.deepEqual(problems(one({ content: [text] }, { formulas: formulas(30) })), []);
});

test("31 named formulas are refused", () => {
  assert.deepEqual(problems(one({ content: [text] }, { formulas: formulas(31) })), [["formulas", "At most 30 named formulas."]]);
});

test("a named formula naming a parameter twice is refused", () => {
  assert.deepEqual(problems(one({ content: [text] }, { formulas: { twice: { params: ["a", "a"], formula: "=a" } } })), [["formulas.twice.params", "names each parameter once."]]);
});

// A screen is named by the app's own screens, never by what every object inherits.
test("a first screen named after an inherited property is refused", () => {
  assert.deepEqual(problems(one({ content: [text] }, { home: "constructor" })), [["home", '"constructor" must name one of the screens: a.']]);
});

test("a navigation item naming an inherited property is refused", () => {
  const navigation = { items: [{ screen: "a", label: "A", icon: "check" }, { screen: "toString", label: "B", icon: "check" }] };
  assert.deepEqual(problems(one({ content: [text] }, { navigation })), [["navigation.items[1].screen", 'screen "toString" doesn\'t exist.']]);
});

// Cards, a gallery and a feed are for the home's people, as a list is: on a public screen they are refused.
const pictured = [{ id: "t_events", key: "events", label: "Events", obsolete: false, fields: [field("e_name", "name", "text"), field("e_photo", "photo", "image"), field("e_at", "at", "datetime")] }];
const PUBLIC_PARTS = [
  ["cards", { title: "=row.name" }],
  ["gallery", { title: "=row.name", image: "=row.photo" }],
  ["feed", { title: "=row.name", text: "=row.name", time: "at" }]
];
for (const [type, settings] of PUBLIC_PARTS) {
  test(`a ${type} part on a public screen is refused`, () => {
    const part = { type, rows: "=data.all", empty: "None yet.", ...settings };
    const definition = {
      home: "a",
      public: { home: "a", tables: { events: { can: ["list"], rows: "all", read: ["name", "photo", "at"] } } },
      screens: { a: { public: true, data: { all: { from: "events" } }, content: [part] } }
    };
    const refused = checkApp(definition, pictured).map((error) => [error.path, error.message]);
    assert.deepEqual(refused, [["screens.a.content[0]", `a ${type} part is for the home's people: a public screen can't have one yet; use a table.`]]);
  });
}
