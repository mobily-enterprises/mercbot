import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { SETTINGS_ON_SCREEN, SETTINGS_SCREEN } from "../../packages/apps/src/shared/screenShape.js";
import { toIds, toNames } from "../../packages/apps/src/shared/definitions.js";
import { isListed, listedAccess, listedStored, narrowed, publicScripts, widening, withoutRemoved } from "../../packages/apps/src/shared/visitorAccess.js";
import { field } from "../support/appFields.mjs";

// App definitions (D-35): the save check, and names ↔ ids so renames never touch an app.
const tables = [
  {
    id: "t_users",
    key: "users",
    label: "Users",
    obsolete: false,
    fields: [
      field("f_name", "name", "text", { required: true }),
      field("f_email", "email", "email"),
      field("f_status", "status", "choice", { choices: ["Active", "On leave", "Left"] }),
      field("f_started", "started", "date"),
      field("f_left", "left_on", "date"),
      { ...field("f_old", "fax", "text"), obsolete: true }
    ]
  },
  { id: "t_deals", key: "deals", label: "Deals", obsolete: false, fields: [field("f_title", "title", "text"), field("f_who", "salesperson", "text"), field("f_amount", "amount", "money"), field("f_stage", "stage", "choice", { choices: ["New", "Won"] })] }
];

const app = () => ({
  home: "list",
  navigation: { items: [{ screen: "list", label: "People", icon: "person" }, { screen: "sales", label: "Sales", icon: "chart" }] },
  screens: {
    list: {
      state: { search: { type: "string", default: "" } },
      data: { people: { from: "users", where: '=state.search == "" || name.lowerAscii().contains(state.search.lowerAscii())', sort: "name" } },
      content: [
        { type: "input", bind: "state.search", label: "Search", icon: "search" },
        {
          type: "table",
          rows: "=data.people",
          columns: [{ label: "Name", value: "=row.name" }, { label: "Status", value: "=row.status", display: "chip" }, { label: "Started", value: "=row.started" }],
          onRowClick: [{ go: { screen: "edit", params: { id: "=row.id" } } }],
          empty: "No one yet: add the people you work with."
        }
      ]
    },
    edit: {
      params: { id: { type: "string" } },
      parent: "list",
      data: { person: { record: "users", id: "=params.id" } },
      content: [
        { type: "text", value: '=data.person.name + " · " + data.person.email', size: "body" },
        {
          type: "form",
          record: "=data.person",
          fields: ["name", "email", "status", { field: "left_on", showIf: '=form.status == "Left"', required: '=form.status == "Left"' }],
          buttons: [{ type: "button", label: "Save", emphasis: "primary", disabled: "=!form.valid || !form.changed", do: [{ update: { record: "=data.person", set: "=form.values" } }, { notify: '="Saved " + form.name' }, { go: { screen: "list" } }] }]
        }
      ]
    },
    sales: {
      data: { won: { from: "deals", where: '=stage == "Won"', groupBy: "salesperson", sum: "amount" } },
      content: [{ type: "grid", columns: 2, content: [{ type: "totals", label: "Won by person", rows: "=data.won" }, { type: "chart", kind: "bar", label: "Won by person", rows: "=data.won", measure: "total" }] }]
    }
  }
});

test("a correct app passes the save check", () => {
  assert.deepEqual(checkApp(app(), tables), []);
});

// A form's field may start at the value the last record was added with (D-198): "remember": true, nothing else.
test("a form's remembered field is true or refused, saying what it does", () => {
  const remembering = (remember) => {
    const definition = app();
    definition.screens.edit.content[1].fields = ["name", { field: "status", remember }];
    return checkApp(definition, tables);
  };
  assert.deepEqual(remembering(true), []);
  assert.deepEqual(remembering("yes"), [{ path: "screens.edit.content[1].fields[1].remember", message: "is true to start the field of a form adding a record at the value the last one was added with." }]);
});

// D-168: the platform picks an app's navigation by the window and draws its Settings page at /apps/<slug>/settings.
test("a definition's own screen named settings is refused, saying the platform's Settings page has that address", () => {
  const definition = app();
  definition.screens.settings = { content: [{ type: "text", value: "Shops" }] };
  assert.deepEqual(checkApp(definition, tables), [{ path: "screens.settings", message: SETTINGS_SCREEN }]);
});

// D-327: a Builder marked its settings screens themselves (chat 180, 21 Dec 2026), and its app had no Settings to reach.
test("a screen marking itself a setting is refused, saying its navigation item carries the mark", () => {
  const definition = app();
  const [key] = Object.keys(definition.screens);
  definition.screens[key].settings = true;
  assert.deepEqual(checkApp(definition, tables), [{ path: `screens.${key}.settings`, message: SETTINGS_ON_SCREEN }]);
});

// D-173 (amends D-168, which still accepted and ignored it): the platform picks the navigation, so a definition never
// says which; the templates lost it, and a cheap model wrote "rail" all the same.
test("navigation.style is refused, saying the platform picks the navigation by the window", () => {
  for (const style of ["rail", "tabs", "bottom"]) {
    const definition = app();
    definition.navigation = { style, items: definition.navigation.items };
    assert.deepEqual(checkApp(definition, tables), [{
      path: "navigation.style",
      message: 'the platform picks the navigation by the window (a bar at the bottom of a phone, a rail on the left wider): leave "style" out.'
    }], style);
  }
});

// Definitions come from a model: a navigation item that isn't one is reported where it is, never a crash of the check.
test("a navigation item that isn't an object is refused at its place, saying what an item is", () => {
  for (const item of [null, "sales", 3]) {
    const definition = app();
    definition.navigation.items = [definition.navigation.items[0], item];
    assert.deepEqual(checkApp(definition, tables), [{
      path: "navigation.items[1]",
      message: 'is a destination of the navigation: { "screen": "<a screen>", "label": "<its name>", "icon": "<an icon>" }.'
    }], String(item));
  }
});

// The same for a screen, a step, a form's field or a record page's chip that isn't one: reported at its place.
test("a screen, step, form field or chip of the wrong shape is refused at its place, never a crash of the check", () => {
  const one = (screen) => ({ home: "a", screens: { a: screen } });
  const cases = [
    [{ home: "list", screens: { ...app().screens, sales: { ...app().screens.sales, parent: "list" }, broken: null } }, "screens.broken", 'is a screen: an object with its parts, such as { "content": [ … ] }.'],
    [one({ content: [{ type: "button", label: "Go", do: [null] }] }), "screens.a.content[0].do[0]", "must be one of: go, create, update, markObsolete, notify, celebrate, openDialog, closeDialog, askBot, runScript, set, if, open, copy, share."],
    [one({ content: [{ type: "form", table: "deals", fields: [null], buttons: [] }] }), "screens.a.content[0].fields[0]", 'is a field\'s name, or { "field": "<name>", … }.'],
    [one({ content: [{ type: "form", table: "deals", fields: "title", buttons: [] }] }), "screens.a.content[0].fields", 'is a list of the fields the form shows, each a field\'s name or { "field": "<name>", … }.'],
    [one({ params: { id: { type: "string" } }, content: [{ type: "record", from: "deals", name: "deal", chips: [null] }] }), "screens.a.content[0].chips", 'is a list, each { "value", "tone"?, "showIf"? }.']
  ];
  for (const [definition, path, message] of cases) {
    const { navigation: _navigation, ...withoutNavigation } = definition;
    assert.deepEqual(checkApp(withoutNavigation, tables), [{ path, message }], path);
  }
});

// Each mistake a save check finds is reported where it is, in words, with a suggestion where a name is near one.
const PARTS = "row, grid, text, chip, spacer, button, input, table, list, chips, select, segmented, fab, field, form, totals, chart, progress, callout, code, timer, tabs, dialog, view, calendars, address_books, " +
  "lines, cards, gallery, feed, header, focus, notice, board, calendar, timeline, supporting, actions";
const MISTAKES = [
  ["a home that names no screen is refused, listing the screens", (broken) => { broken.home = "start"; },
    { path: "home", message: '"start" must name one of the screens: list, edit, sales.' }],
  ["a misspelt field in a query's where is refused, with the field it's near", (broken) => { broken.screens.list.data.people.where = '=stauts == "Active"'; },
    { path: "screens.list.data.people.where", message: 'users has no field "stauts". Did you mean "status"?' }],
  ["a misspelt sort is refused, with the field it's near", (broken) => { broken.screens.list.data.people.sort = "nmae"; },
    { path: "screens.list.data.people.sort", message: 'users has no field "nmae". Did you mean "name"?' }],
  ["a form's field the table doesn't have is refused at the field", (broken) => { broken.screens.edit.content[1].fields.push("phone"); },
    { path: "screens.edit.content[1].fields[4]", message: 'users has no field "phone".' }],
  ["a query of a table that doesn't exist is refused, with the table it's near", (broken) => { broken.screens.sales.data.won.from = "deal"; },
    { path: "screens.sales.data.won.from", message: 'there is no table "deal". Did you mean "deals"?' }],
  ["a where the database can't run is refused", (broken) => { broken.screens.list.data.long = { from: "users", where: "=name.size() > 3" }; },
    { path: "screens.list.data.long.where", message: '"name.size() > 3" can\'t be turned into a database query' }],
  ["a formula of the wrong types is refused in the formula engine's words", (broken) => { broken.screens.list.content[1].columns[0].value = "=row.name + 1"; },
    { path: "screens.list.content[1].columns[0].value", message: "no such overload: string + int" }],
  ["going to a screen without the params it needs is refused", (broken) => { broken.screens.list.content[1].onRowClick = [{ go: { screen: "edit" } }]; },
    { path: "screens.list.content[1].onRowClick[0].go.params", message: 'screen "edit" needs "id".' }],
  ["a part that isn't one is refused, listing the parts", (broken) => { broken.screens.edit.content.push({ type: "marquee" }); },
    { path: "screens.edit.content[2]", message: `"marquee" isn't a known part. Parts: records (a ready-made piece showing a table's records), ${PARTS}.` }],
  ["a setting a part doesn't take is refused", (broken) => { broken.screens.edit.content.push({ type: "text", value: "Hi", style: "color: red" }); },
    { path: "screens.edit.content[2].style", message: '"style" isn\'t a setting of text.' }]
];
for (const [title, breakIt, mistake] of MISTAKES) {
  test(title, () => {
    const broken = app();
    breakIt(broken);
    assert.deepEqual(checkApp(broken, tables), [mistake]);
  });
}

test("a save reports every mistake at once, in the definition's order", () => {
  const broken = app();
  for (const [, breakIt] of MISTAKES) breakIt(broken);
  assert.deepEqual(checkApp(broken, tables).map((mistake) => mistake.path), [
    "home",
    "screens.list.data.people.where",
    "screens.list.data.people.sort",
    "screens.edit.content[1].fields[4]",
    "screens.sales.data.won.from",
    "screens.list.data.long.where",
    "screens.list.content[1].columns[0].value",
    "screens.list.content[1].onRowClick[0].go.params",
    "screens.edit.content[2]",
    "screens.edit.content[3].style"
  ]);
});

test("removed fields can't be used", () => {
  const broken = app();
  broken.screens.list.content[1].columns.push({ label: "Fax", value: "=row.fax" });
  assert.deepEqual(checkApp(broken, tables), [{ path: "screens.list.content[1].columns[3].value", message: 'users has no field "fax".' }]);
});

test("names become ids everywhere, inside formulas too, and come back", () => {
  const { definition, errors } = toIds(app(), tables);
  assert.deepEqual(errors, []);
  const people = definition.screens.list.data.people;
  assert.equal(people.from, "t_users");
  assert.equal(people.sort, "f_name");
  assert.equal(people.where, '=state.search == "" || f_name.lowerAscii().contains(state.search.lowerAscii())');
  assert.equal(definition.screens.list.content[1].columns[0].value, "=row.f_name");
  assert.equal(definition.screens.list.content[1].onRowClick[0].go.params.id, "=row.id");
  const form = definition.screens.edit.content[1];
  assert.deepEqual(form.fields.slice(0, 3), ["f_name", "f_email", "f_status"]);
  assert.equal(form.fields[3].field, "f_left");
  assert.equal(form.fields[3].showIf, '=form.f_status == "Left"');
  assert.equal(form.buttons[0].disabled, "=!form.valid || !form.changed");
  assert.equal(definition.screens.edit.content[0].value, '=data.person.f_name + " · " + data.person.f_email');
  assert.deepEqual([definition.screens.sales.data.won.groupBy, definition.screens.sales.data.won.sum], ["f_who", "f_amount"]);
  assert.equal(definition.screens.sales.content[0].columns, 2, "a grid's column count is left alone");
  assert.deepEqual(toNames(definition, tables), app());
});

test("a renamed field shows its new name; a removed one stays an id the screen skips", () => {
  const { definition } = toIds(app(), tables);
  const renamed = structuredClone(tables);
  renamed[0].fields[0].key = "full_name";
  renamed[0].fields[1].obsolete = true;
  const shown = toNames(definition, renamed);
  assert.equal(shown.screens.list.content[1].columns[0].value, "=row.full_name");
  assert.equal(shown.screens.edit.content[1].fields[1], "f_email");
});

test("charts draw only totals, and a total needs a summed or averaged query", () => {
  const broken = app();
  broken.screens.sales.data.byStage = { from: "deals", groupBy: "stage" };
  broken.screens.sales.content.push(
    { type: "chart", kind: "pie", rows: "=data.byStage", measure: "total" },
    { type: "chart", kind: "donut", rows: "=data.byStage" },
    { type: "chart", rows: "=data.won", colour: "red" }
  );
  broken.screens.list.content.push({ type: "chart", rows: "=data.people" });
  assert.deepEqual(checkApp(broken, tables).map((error) => `${error.path}: ${error.message}`), [
    "screens.list.content[2].rows: must name a query with groupBy or a script.",
    "screens.sales.content[1].measure: total needs a query with sum or avg; use count otherwise.",
    "screens.sales.content[2].kind: must be one of: bar, line, pie.",
    'screens.sales.content[3].colour: "colour" isn\'t a setting of chart.'
  ]);
});

const publicApp = () => ({
  public: {
    home: "contact",
    signIn: "required",
    tables: {
      users: { can: ["list", "get", "create", "update"], rows: "own", owner: "email", read: ["name"], write: ["name"] },
      deals: { can: ["list"], rows: '=stage == "Won"', read: ["stage"] }
    }
  },
  home: "list",
  screens: {
    ...app().screens,
    sales: { ...app().screens.sales, parent: "list" },
    contact: {
      public: true,
      content: [
        { type: "text", value: '="Hello " + visitor.email', size: "title" },
        { type: "form", table: "users", fields: ["name", "email"], buttons: [{ type: "button", label: "Send", do: [{ create: { table: "users", values: "=form.values" } }, { go: { screen: "mine" } }] }] }
      ]
    },
    mine: {
      public: true,
      data: { me: { from: "users" }, won: { from: "deals", groupBy: "stage" } },
      content: [
        { type: "table", rows: "=data.me", columns: [{ label: "Name", value: "=row.name" }], onRowClick: [{ go: { screen: "edit_me", params: { id: "=row.id" } } }], empty: "You haven't joined yet." },
        { type: "chart", rows: "=data.won" }
      ]
    },
    edit_me: {
      public: true,
      params: { id: { type: "string" } },
      data: { me: { record: "users", id: "=params.id" } },
      content: [{ type: "form", record: "=data.me", fields: ["name"], buttons: [{ type: "button", label: "Save", do: [{ update: { record: "=data.me", set: "=form.values" } }] }] }]
    }
  }
});
/** The save check's words for a public app broken by `breakIt`, each "path: message". */
const publicMistakes = (breakIt) => {
  const broken = publicApp();
  breakIt(broken);
  return checkApp(broken, tables).map((error) => `${error.path}: ${error.message}`);
};
const PUBLIC_STEPS = "on a public screen, steps can go, notify, open or close a dialog, set a screen value, open an address, copy, share, or save a form; never ask a bot or mark records obsolete.";

test("a public app whose screens fit its visitor access passes the save check", () => {
  assert.deepEqual(checkApp(publicApp(), tables), []);
});

test("a public app's visitor access and forms are stored by ids and read back by names", () => {
  const { definition } = toIds(publicApp(), tables);
  assert.deepEqual(definition.public.tables, {
    t_users: { can: ["list", "get", "create", "update"], rows: "own", owner: "f_email", read: ["f_name"], write: ["f_name"] },
    t_deals: { can: ["list"], rows: '=f_stage == "Won"', read: ["f_stage"] }
  });
  assert.equal(definition.screens.contact.content[1].table, "t_users");
  assert.deepEqual(toNames(definition, tables).public, publicApp().public);
});

test("a public app's home must be one of its public screens", () => {
  assert.deepEqual(publicMistakes((broken) => { broken.public.home = "list"; }), ["public.home: must name a public screen: contact, mine, edit_me."]);
});

test("visitors reaching their own records must sign in", () => {
  assert.deepEqual(publicMistakes((broken) => { broken.public.signIn = "none"; }), ['public.signIn: "own" records need visitors to sign in: set signIn to required.']);
});

test("a table on the earlier visitor rules is refused, saying how to list what visitors may reach", () => {
  assert.deepEqual(publicMistakes((broken) => { broken.public.tables.deals = { read: '=stage == "Won"', create: "yes", delete: true }; }), [
    'public.tables.deals: uses the earlier visitor rules (read, owner, create, update). List what visitors may reach instead: can (any of list, get, create, update, delete), rows (all, own or a formula), owner, and the fields they read and write, e.g. { "can": ["list", "get", "update"], "rows": "own", "owner": "email", "read": ["name", "status"], "write": ["name"] }.',
    "screens.mine.data.won: visitors can't list deals: add \"list\" to public.tables.deals.can.",
    "screens.mine.data.won.groupBy: visitors can't read deals.stage: add \"stage\" to public.tables.deals.read."
  ]);
});

test("a field visitor access names must be one of the table's, with the field it's near", () => {
  assert.deepEqual(publicMistakes((broken) => { broken.public.tables.deals.read = ["stagee"]; }), [
    'public.tables.deals.read[0]: deals has no field "stagee". Did you mean "stage"?',
    "screens.mine.data.won.groupBy: visitors can't read deals.stage: add \"stage\" to public.tables.deals.read."
  ]);
});

test("the owner of visitors' own records must be an email field, which visitors never write", () => {
  assert.deepEqual(publicMistakes((broken) => { broken.public.tables.users.owner = "name"; }), [
    "public.tables.users.owner: must name an email field of this table.",
    "public.tables.users.write: name is the owner, which the server fills in with the visitor's email: leave it out of write.",
    "screens.contact.content[1].fields[1]: visitors can't write users.email: add \"email\" to public.tables.users.write."
  ]);
});

test("a public screen's query needs its table's list in visitor access", () => {
  assert.deepEqual(publicMistakes((broken) => { broken.public.tables.users.can = ["get", "create", "update"]; }), [
    "screens.mine.data.me: visitors can't list users: add \"list\" to public.tables.users.can."
  ]);
});

test("a public form adds exactly what it shows", () => {
  assert.deepEqual(publicMistakes((broken) => { broken.screens.contact.content[1].buttons[0].do[0].create.values = { name: '="x"' }; }), [
    'screens.contact.content[1].buttons[0].do[0].create.values: on a public screen, a form adds exactly what it shows: "=form.values".'
  ]);
});

test("a public screen's step never asks a bot", () => {
  assert.deepEqual(publicMistakes((broken) => {
    broken.screens.mine.content[0].rowActions = [{ type: "button", label: "x", do: [{ askBot: { bot: "Otto", task: '="x"' } }] }];
  }), [`screens.mine.content[0].rowActions[0].do[0]: ${PUBLIC_STEPS}`]);
});

test("a public screen's step never marks records obsolete", () => {
  assert.deepEqual(publicMistakes((broken) => {
    broken.screens.mine.content[0].rowActions = [{ type: "button", label: "x", do: [{ markObsolete: { record: "=data.me" } }] }];
  }), [
    "screens.mine.content[0].rowActions[0].do[0].markObsolete.record: must name a single-record query.",
    `screens.mine.content[0].rowActions[0].do[0]: ${PUBLIC_STEPS}`
  ]);
});

test("a public screen goes only to another public screen", () => {
  assert.deepEqual(publicMistakes((broken) => {
    broken.screens.mine.content[0].rowActions = [{ type: "button", label: "x", do: [{ go: { screen: "list" } }] }];
  }), ["screens.mine.content[0].rowActions[0].do[0].go.screen: a public screen can only go to another public screen."]);
});

test("on a public screen, a button outside the edit form never changes its record", () => {
  assert.deepEqual(publicMistakes((broken) => {
    broken.screens.edit_me.content.push({ type: "button", label: "Sneak", do: [{ update: { record: "=data.me", set: { name: '="x"' } } }] });
  }), [
    "screens.edit_me.content[1].do[0]: on a public screen, only an edit form's button can change its record.",
    'screens.edit_me.content[1].do[0].update.set: on a public screen, a form saves exactly what it shows: "=form.values".'
  ]);
});

test("a public edit form saves exactly what it shows", () => {
  assert.deepEqual(publicMistakes((broken) => { broken.screens.edit_me.content[0].buttons[0].do[0].update.set = { name: '="x"' }; }), [
    'screens.edit_me.content[0].buttons[0].do[0].update.set: on a public screen, a form saves exactly what it shows: "=form.values".'
  ]);
});

test("a form is either an edit form or an add form, never both", () => {
  const both = app();
  both.screens.edit.content[1].table = "users";
  assert.deepEqual(checkApp(both, tables).map((error) => error.message), ['a form needs exactly one of record (to edit) or table (to add a new record), or fields of its own ({ "key", "type", "label" }) that save no record.']);
});

test("a public app broken many ways reports every mistake at once, in order", () => {
  const messages = publicMistakes((broken) => {
    broken.public.home = "list";
    broken.public.signIn = "none";
    broken.public.tables.deals = { read: "=stagee", create: "yes", delete: true };
    broken.public.tables.users.owner = "name";
    broken.public.tables.users.can = ["get", "create", "update"];
    broken.screens.mine.content[0].rowActions = [{ type: "button", label: "x", do: [{ askBot: { bot: "Otto", task: '="x"' } }, { markObsolete: { record: "=data.me" } }, { go: { screen: "list" } }] }];
    broken.screens.contact.content[1].buttons[0].do[0].create.values = { name: '="x"' };
    broken.screens.edit_me.content.push({ type: "button", label: "Sneak", do: [{ update: { record: "=data.me", set: { name: '="x"' } } }] });
  });
  assert.deepEqual(messages.map((line) => line.slice(0, line.indexOf(": "))), [
    "public.tables.deals.read",
    "public.home",
    "public.tables.users.owner",
    "public.signIn",
    "public.tables.users.write",
    "public.tables.deals",
    "screens.mine.data.me",
    "screens.contact.content[1].fields[1]",
    "screens.mine.data.won",
    "screens.mine.data.won.groupBy",
    "screens.contact.content[1].buttons[0].do[0].create.values",
    "screens.mine.content[0].rowActions[0].do[1].markObsolete.record",
    "screens.mine.content[0].rowActions[0].do[0]",
    "screens.mine.content[0].rowActions[0].do[1]",
    "screens.mine.content[0].rowActions[0].do[2].go.screen",
    "screens.edit_me.content[1].do[0]",
    "screens.edit_me.content[1].do[0].update.set"
  ]);
});

// The Calendars and Address books parts (D-246, D-249) link the home's own calendars and books, as a member of the home:
// a public screen's visitors can't use them, so one there is refused, as a list is.
test("a public screen can't hold a Calendars or Address books part, which are for the home's people", () => {
  for (const type of ["calendars", "address_books"]) {
    const definition = { home: "join", public: { home: "join", tables: {} }, screens: { join: { public: true, content: [{ type, title: "Ours" }] } } };
    assert.deepEqual(checkApp(definition, tables), [{
      path: "screens.join.content[0]",
      message: `a ${type === "calendars" ? "Calendars" : "Address books"} part is for the home's people: a public screen can't have one.`
    }], type);
    definition.screens.join.public = false;
    definition.public = undefined;
    assert.deepEqual(checkApp(definition, tables), [], `${type} on a member's screen`);
  }
});

// Visitor access lists what visitors may reach (D-66), and every public screen must fit in it.
const access = () => ({
  home: "mine",
  public: {
    home: "mine",
    signIn: "required",
    tables: {
      users: { can: ["list", "get", "create", "update"], rows: "own", owner: "email", read: ["name", "status"], write: ["name", "status"] },
      deals: { can: ["list"], rows: '=stage == "Won"', read: ["salesperson", "amount"] }
    }
  },
  screens: {
    inside: { parent: "mine", data: { all: { from: "users" } }, content: [{ type: "table", rows: "=data.all", columns: [{ label: "Left", value: "=row.left_on" }], empty: "No one has left." }] },
    mine: {
      public: true,
      data: { me: { from: "users", sort: "name" }, won: { from: "deals", groupBy: "salesperson", sum: "amount" } },
      content: [
        { type: "table", rows: "=data.me", columns: [{ label: "Name", value: "=row.name" }], onRowClick: [{ go: { screen: "edit", params: { id: "=row.id" } } }], empty: "You haven't joined yet." },
        { type: "chart", rows: "=data.won", measure: "total" },
        { type: "form", table: "users", fields: ["name", "email"], buttons: [{ type: "button", label: "Join", do: [{ create: { table: "users", values: "=form.values", preset: { status: "Active" } } }] }] }
      ]
    },
    edit: {
      public: true,
      params: { id: { type: "string" } },
      data: { me: { record: "users", id: "=params.id" } },
      content: [{ type: "form", record: "=data.me", fields: ["name", { field: "status", showIf: '=form.name != ""' }], buttons: [{ type: "button", label: "Save", do: [{ update: { record: "=data.me", set: "=form.values" } }] }] }]
    }
  }
});
/** The save check's words for `access()` broken as the next tests break it, each "path: message". */
const brokenAccessMistakes = () => {
  const broken = access();
  broken.public.signIn = "none";
  Object.assign(broken.public.tables.users, { can: ["list", "create", "update", "remove"], read: ["name"], write: ["name", "email"] });
  broken.public.tables.deals = { can: ["list", "update"], rows: "=stagee", read: "salesperson", create: true };
  return checkApp(broken, tables).map((error) => `${error.path}: ${error.message}`);
};
const linkedTables = [...tables, { id: "t_notes", key: "notes", label: "Notes", obsolete: false, fields: [field("f_note", "note", "text"), field("f_deal", "deal", "link", { target: "t_deals" })] }];
const notesApp = (tablesListed) => ({ home: "add", public: { home: "add", tables: tablesListed }, screens: { add: { public: true, content: [{ type: "text", value: "Hi" }] } } });

test("listed visitor access passes the save check, with a form showing the owner, which the server fills in", () => {
  assert.deepEqual(checkApp(access(), tables), [], "a form may show the owner: the server fills it in");
});

test("listed visitor access is stored by ids and read back by names", () => {
  const { definition } = toIds(access(), tables);
  assert.deepEqual(definition.public.tables, {
    t_users: { can: ["list", "get", "create", "update"], rows: "own", owner: "f_email", read: ["f_name", "f_status"], write: ["f_name", "f_status"] },
    t_deals: { can: ["list"], rows: '=f_stage == "Won"', read: ["f_who", "f_amount"] }
  });
  assert.deepEqual(toNames(definition, tables).public, access().public);
});

test("visitor access's own settings are refused where they're wrong", () => {
  assert.deepEqual(brokenAccessMistakes().filter((line) => line.startsWith("public.")), [
    'public.tables.deals.rows: deals has no field "stagee". Did you mean "stage"?',
    'public.tables.users.can: lists what visitors may do: any of list, get, create, update, delete.',
    'public.signIn: "own" records need visitors to sign in: set signIn to required.',
    "public.tables.users.write: email is the owner, which the server fills in with the visitor's email: leave it out of write.",
    "public.tables.deals.create: isn't a visitor setting; settings are can, rows, owner, read, write.",
    'public.tables.deals.rows: Unknown variable: stagee',
    'public.tables.deals.can: visitors may only change their own records: update needs rows: own.',
    'public.tables.deals.read: lists field names, like ["name", "email"].'
  ]);
});

test("a public screen reaching past visitor access is refused at the part, saying what to add", () => {
  assert.deepEqual(brokenAccessMistakes().filter((line) => line.startsWith("screens.")), [
    "screens.mine.content[0]: visitors can't open records of users: add \"get\" to public.tables.users.can.",
    "screens.edit.content[0].fields[1]: visitors can't read users.status: add \"status\" to public.tables.users.read.",
    "screens.edit.content[0].fields[1]: visitors can't write users.status: add \"status\" to public.tables.users.write.",
    "screens.mine.data.won.groupBy: visitors can't read deals.salesperson: add \"salesperson\" to public.tables.deals.read.",
    "screens.mine.data.won.sum: visitors can't read deals.amount: add \"amount\" to public.tables.deals.read."
  ]);
});

test("a screen visitors never see isn't held to visitor access", () => {
  assert.deepEqual(brokenAccessMistakes().filter((line) => line.startsWith("screens.inside") || line.includes("left_on")), []);
});

// A public form's fixed preset (status "Active") is written by the server past the fence (D-66, amended 2026-12-02),
// so it needs no place in write; a preset of the page's param is the visitor's to pick, so it does.
test("a public form's fixed preset needs no place in write", () => {
  assert.deepEqual(brokenAccessMistakes().filter((line) => line.includes("create.preset")), [], "status, preset Active, though write lacks it");
});

test("a public form's preset of the page's param is the visitor's to write, so it needs its place in write", () => {
  const picked = access();
  picked.screens.mine.params = { team: { type: "string" } };
  picked.screens.mine.content[2].buttons[0].do[0].create.preset = { status: "Active", left_on: "=params.team" };
  picked.public.tables.users.write = ["email"];
  assert.deepEqual(checkApp(picked, tables).map((error) => `${error.path}: ${error.message}`).filter((line) => line.includes("create.preset")), [
    "screens.mine.content[2].buttons[0].do[0].create.preset.left_on: visitors can't write users.left_on: add \"left_on\" to public.tables.users.write."
  ]);
});

test("a link visitors write needs its target table listed in visitor access", () => {
  assert.deepEqual(checkApp(notesApp({ notes: { can: ["create"], write: ["note", "deal"] } }), linkedTables).map((error) => `${error.path}: ${error.message}`), [
    "public.tables.notes.write: deal links to deals: list deals in public.tables too."
  ]);
});

test("a create-only table needs no rows, and a table listed for its links no operations", () => {
  assert.deepEqual(checkApp(notesApp({ notes: { can: ["create"], write: ["note", "deal"] }, deals: { can: [] } }), linkedTables), []);
});

// A table listed for its link labels alone says whose records: a link reaches only the rows.
test("a table listed for its link labels says which records visitors reach", () => {
  const labels = (deals) => checkApp(notesApp({ notes: { can: ["create"], write: ["note", "deal"] }, deals }), linkedTables).map((error) => `${error.path}: ${error.message}`);
  assert.deepEqual(labels({ can: [], read: ["title"] }), ['public.tables.deals.rows: says which records visitors reach: all, own, or a formula like "=listed == true".']);
  assert.deepEqual(labels({ can: [], read: ["title"], rows: "all" }), []);
});

test("a create-only table, as an earlier contact form derives, needs no rows for what it gives back", () => {
  assert.deepEqual(checkApp(notesApp({ notes: { can: ["create"], write: ["note", "deal"] }, deals: { can: ["create"], read: ["title"] } }), linkedTables), []);
});

// An app on the earlier visitor rules (before D-66's listed access).
const legacy = () => ({
  home: "mine",
  public: { home: "mine", signIn: "required", tables: { users: { read: "own", owner: "email", create: true, update: "own" }, deals: { read: '=stage == "Won"' } } },
  screens: {
    inside: { data: { all: { from: "users" } }, content: [{ type: "table", rows: "=data.all", columns: [{ label: "Left", value: "=row.left_on" }] }] },
    mine: {
      public: true,
      data: { me: { from: "users", where: '=status != "Left"' }, won: { from: "deals", groupBy: "stage" } },
      content: [
        { type: "table", rows: "=data.me", columns: [{ label: "Name", value: "=row.name" }] },
        { type: "chart", rows: "=data.won" },
        { type: "form", table: "users", fields: ["name", "email"], buttons: [{ type: "button", label: "Join", do: [{ create: { table: "users", values: "=form.values", preset: { started: "=today()" } } }] }] }
      ]
    }
  }
});
// A linked table that isn't listed is, for its records' titles alone, so link labels keep showing.
const titledTables = [...tables.map((table) => ({ ...table, titleFieldId: table.fields[0].id })), { id: "t_notes", key: "notes", label: "Notes", obsolete: false, titleFieldId: "f_note", fields: [field("f_note", "note", "text"), field("f_deal", "deal", "link", { target: "t_deals" })] }];
const legacyNotes = { home: "all", public: { home: "all", tables: { notes: { read: "all" } } }, screens: { all: { public: true, data: { all: { from: "notes" } }, content: [{ type: "table", rows: "=data.all", columns: [{ label: "Deal", value: "=row.deal" }] }] } } };
const listedNotes = { ...legacyNotes, public: { home: "all", tables: { notes: { can: ["list"], rows: "all", read: ["deal"] } } } };

test("an app on the earlier visitor rules isn't listed, and can't be saved any more", () => {
  assert.equal(isListed(legacy().public), false);
  const refused = checkApp(legacy(), tables).map((error) => `${error.path}: ${error.message}`).join("\n");
  const earlier = (table) => `public.tables.${table}: uses the earlier visitor rules (read, owner, create, update). List what visitors may reach instead: ` +
    'can (any of list, get, create, update, delete), rows (all, own or a formula), owner, and the fields they read and write, ' +
    'e.g. { "can": ["list", "get", "update"], "rows": "own", "owner": "email", "read": ["name", "status"], "write": ["name"] }.';
  assert.deepEqual(refused.split("\n").filter((line) => line.startsWith("public.")), [earlier("users"), earlier("deals")]);
});

test("an app on the earlier visitor rules reaches what its public screens use", () => {
  assert.deepEqual(listedAccess(legacy(), tables), {
    users: { can: ["list", "get", "create", "update"], rows: "own", owner: "email", read: ["status", "name", "email"], write: ["name"] },
    deals: { can: ["list", "get"], rows: '=stage == "Won"', read: ["stage"], write: [] }
  });
});

test("an app on the earlier visitor rules reaches a linked table it doesn't list, for its records' titles", () => {
  assert.deepEqual(listedAccess(legacyNotes, titledTables), {
    notes: { can: ["list", "get"], rows: "all", read: ["deal", "note"], write: [] },
    deals: { can: [], rows: "all", read: ["title"], write: [] }
  });
  const form = { home: "add", public: { home: "add", tables: { notes: { create: true } } }, screens: { add: { public: true, content: [{ type: "form", table: "notes", fields: ["note", "deal"], buttons: [{ type: "button", label: "Add", do: [{ create: { table: "notes", values: "=form.values" } }] }] }] } } };
  assert.deepEqual(listedAccess(form, titledTables), {
    notes: { can: ["create"], read: ["note"], write: ["note", "deal"] },
    deals: { can: [], rows: "all", read: ["title"], write: [] }
  }, "a form can still link to a table it doesn't list");
});

test("an app already on listed visitor access is taken as it is", () => {
  assert.equal(listedAccess(listedNotes, titledTables), listedNotes.public.tables);
});

// The same derivation on a stored definition (by ids), as restoring and the upgrade use it.
test("a stored definition on the earlier visitor rules gets the same listed access, its screens as they were", () => {
  const stored = toIds(legacy(), tables).definition;
  assert.deepEqual(listedStored(stored, tables).public.tables, toIds({ public: { tables: listedAccess(legacy(), tables) } }, tables).definition.public.tables);
  assert.deepEqual(listedStored(stored, tables).screens, stored.screens);
});

test("a stored definition already on listed visitor access is taken as it is", () => {
  const storedListed = toIds(listedNotes, titledTables).definition;
  assert.equal(listedStored(storedListed, titledTables), storedListed);
});

test("visitor access compared: what widens it, narrowing it, and a draft losing what was taken away", () => {
  const before = {
    users: { can: ["list", "get"], rows: "own", owner: "email", read: ["name", "status"], write: ["name"] },
    deals: { can: ["list"], rows: "all", read: ["amount"] }
  };
  assert.deepEqual(widening(before, before), []);
  assert.deepEqual(widening(before, { users: { ...before.users, can: ["list"], read: ["name"] } }), [], "less is never wider");
  const after = {
    users: { can: ["list", "get", "update"], rows: "all", owner: "email", read: ["name", "status", "started"], write: ["name"] },
    deals: { can: ["list"], rows: '=stage == "Won"', read: ["amount"] },
    notes: { can: [] }
  };
  assert.deepEqual(widening(before, after), [
    { table: "users", what: "can", name: "update" },
    { table: "users", what: "read", name: "started" },
    { table: "users", what: "rows" },
    { table: "notes", what: "table" }
  ]);
  assert.deepEqual(widening(before, { users: { ...before.users, owner: "work_email" } }), [{ table: "users", what: "owner" }]);

  const narrower = narrowed(before, { users: { can: ["list", "delete"], read: ["name", "salary"], write: [] } });
  assert.deepEqual(narrower, { users: { can: ["list"], rows: "own", owner: "email", read: ["name"], write: [] } }, "only takes away; rows and owner stay");
  const draft = {
    users: { can: ["list", "get", "create"], rows: "own", owner: "email", read: ["name", "status", "left_on"], write: ["name", "status"] },
    deals: { can: ["list"], rows: "all", read: ["amount", "stage"] },
    notes: { can: [] }
  };
  assert.deepEqual(withoutRemoved(draft, before, narrower), {
    users: { can: ["list", "create"], rows: "own", owner: "email", read: ["name", "left_on"], write: ["status"] },
    notes: { can: [] }
  });

  const scripted = { screens: { inside: { data: { a: { script: "a" } } }, board: { public: true, data: { list: { from: "users" }, best: { script: "top" } } } } };
  assert.deepEqual(publicScripts(scripted), [{ screen: "board", query: "best", script: "top" }]);
});

test("a public create form fills every required field, by showing it or with a fixed preset", () => {
  const form = (preset) => ({
    public: { home: "join", tables: { deals: { can: ["create"], write: ["title", "stage"] } } },
    home: "join",
    screens: { join: { public: true, content: [{ type: "form", table: "deals", fields: ["title"], buttons: [{ type: "button", label: "Send", do: [{ create: { table: "deals", values: "=form.values", ...(preset ? { preset } : {}) } }] }] }] } }
  });
  const required = structuredClone(tables);
  required[1].fields.find((field) => field.key === "stage").options.required = true;
  assert.deepEqual(checkApp(form(), required).map((error) => error.message), ['stage is required: show it in the form, or give it a fixed value in preset, e.g. "preset": { "stage": "New" }.']);
  assert.deepEqual(checkApp(form({ stage: "New" }), required), []);
  assert.deepEqual(toIds(form({ stage: "New" }), required).definition.screens.join.content[0].buttons[0].do[0].create.preset, { f_stage: "New" });
  assert.deepEqual(checkApp(form({ stage: "New", title: "=today()" }), required), [], "today() and now() work in a preset");
  assert.deepEqual(checkApp(form({ stage: "=form.title" }), required).map((error) => error.message), [
    'a preset is a fixed value, "=today()" / "=now()", or one of the screen\'s params ("=params.event"); it can\'t read the form or the visitor.'
  ]);
  // The owner of a visitor's own rows is theirs from signing in, set by the server: required, it needs no field or preset.
  const owned = required.map((table) => (table.key === "deals" ? { ...table, fields: [...table.fields, field("f_email", "email", "email", { required: true })] } : table));
  const signedIn = (signIn) => ({ ...form({ stage: "New" }), public: { home: "join", signIn, tables: { deals: { can: ["create"], rows: "own", owner: "email", write: ["title", "stage"] } } } });
  assert.deepEqual(checkApp(signedIn("required"), owned), []);
  assert.deepEqual(checkApp(signedIn("none"), owned).map((error) => error.message), [
    '"own" records need visitors to sign in: set signIn to required.',
    'email is required: show it in the form, or give it a fixed value in preset, e.g. "preset": { "email": "…" }.'
  ], "without sign-in, nobody's email is known");
});

test("a list's search box: true or a label, and only on a list of a table's records", () => {
  const searched = app();
  searched.screens.list.content[1].search = "Find a person";
  assert.deepEqual(checkApp(searched, tables), []);
  searched.screens.list.content[1].search = 3;
  assert.deepEqual(checkApp(searched, tables), [{ path: "screens.list.content[1].search", message: 'is true, or the search box\'s label such as "Find a contact".' }]);
});

// A form's own name for a field (D-141) is plain words: a formula, a blank or an over-long name is refused.
test("a form names a field its own way in plain words only", () => {
  const notes = [{ id: "t_n", key: "notes", label: "Notes", obsolete: false, fields: [{ id: "f_t", key: "title", label: "Title", type: "text", options: {}, obsolete: false }] }];
  const errorsFor = (label) => checkApp({ home: "s", screens: { s: { content: [{ type: "form", table: "notes", fields: [{ field: "title", label }], buttons: [] }] } } }, notes);
  assert.deepEqual(errorsFor("Aisle"), []);
  for (const label of ["=row.title", "", " padded", "x".repeat(61)]) {
    assert.deepEqual(errorsFor(label), [{ path: "screens.s.content[0].fields[0].label", message: "is the form's own name for the field: plain words, 1 to 60 characters." }], JSON.stringify(label));
  }
});

// A progress bar (D-143) shows a number out of its most (100 unless it says): numbers or number formulas only.
test("a progress bar shows a number out of its most, and refuses anything else", () => {
  const shown = app();
  shown.screens.sales.content.push({ type: "progress", label: "Won", value: "=2.0", max: "=4.0" }, { type: "progress", value: 40 });
  assert.deepEqual(checkApp(shown, tables), []);
  const broken = app();
  broken.screens.sales.content.push({ type: "progress", value: '="half"' }, { type: "progress" }, { type: "progress", value: 3, max: 0 });
  assert.deepEqual(checkApp(broken, tables).map((error) => `${error.path}: ${error.message}`), [
    "screens.sales.content[1].value: must be a number, but this formula gives string.",
    "screens.sales.content[2].value: is how far along it is: a number, or a formula giving one, such as \"=data.course.done\".",
    "screens.sales.content[3].max: is a number over 0 (100 unless it says), or a formula giving one."
  ]);
});

// A celebration (D-143) is a step: its words, or a formula giving them; a public screen may celebrate too.
test("a button celebrates with words or a formula, on a public screen too", () => {
  const party = app();
  party.screens.edit.content[1].buttons[0].do.push({ celebrate: '="Saved " + form.name' });
  party.screens.list.content[1].onRowClick.push({ celebrate: "Well done!" });
  party.public = { home: "thanks", tables: {} };
  party.screens.thanks = { public: true, content: [{ type: "button", label: "Hooray", do: [{ celebrate: "You did it!" }] }] };
  assert.deepEqual(checkApp(party, tables), []);
  party.screens.list.content[1].onRowClick.push({ celebrate: { text: "x" } }, { celebrate: "=1.0" });
  assert.deepEqual(checkApp(party, tables).map((error) => `${error.path}: ${error.message}`), [
    "screens.list.content[1].onRowClick[2].celebrate: is the words to celebrate with, or a formula giving them.",
    "screens.list.content[1].onRowClick[3].celebrate: must be string, but this formula gives double."
  ]);
});

// An app's own files for its programs (D-146): text by a file name, read-only on the computer, and never on a public app.
test("an app's computer files are named files of text, and a public app has no computer", () => {
  const computer = { files: { "tests/check.py": "assert True\n", "lib.js": "module.exports = 1;\n" }, internet: false };
  assert.deepEqual(checkApp({ ...app(), computer }, tables), []);
  assert.deepEqual(checkApp({ ...app(), computer: { files: { "../up.py": "x", ".hidden": "x", "ok.py": 3 }, internet: "yes", disk: 1 } }, tables), [
    { path: "computer.disk", message: "isn't a setting of the computer: files and internet are." },
    { path: "computer.internet", message: "is true or false: whether its programs may reach the internet." },
    { path: "computer.files.../up.py", message: 'is named with letters, digits, _ . - and up to 3 folders, like "tests/check.py".' },
    { path: "computer.files..hidden", message: 'is named with letters, digits, _ . - and up to 3 folders, like "tests/check.py".' },
    { path: "computer.files.ok.py", message: "is the file's text." }
  ]);
  const visible = { ...app(), public: { home: "list", tables: { users: { can: ["list"], read: ["name"] } } }, screens: { ...app().screens, list: { ...app().screens.list, public: true } } };
  const withComputer = checkApp({ ...visible, computer }, tables).filter((error) => error.path === "computer");
  assert.deepEqual(withComputer, [{ path: "computer", message: "an app whose scripts run programs on its bot's computer stays inside the home: a public app can't have one." }]);
});

// What an app's bot is told for it and offers on each screen (D-147): a brief of a few plain sentences, and at most 4
// short questions on each screen the app has.
test("an app's brief is a few plain sentences, and its suggestions at most 4 short questions on screens it has", () => {
  const good = { brief: "Help people keep their team list up to date.", suggestions: { list: ["Who joined this month?", "Who is on leave?"] } };
  assert.deepEqual(checkApp({ ...app(), ...good }, tables), []);
  const five = ["One?", "Two?", "Three?", "Four?", "Five?"];
  assert.deepEqual(checkApp({ ...app(), brief: "x".repeat(1001), suggestions: { list: five, nowhere: ["Hi?"], edit: [""], sales: ["y".repeat(81)] } }, tables), [
    { path: "brief", message: "is at most 1000 characters: a few sentences." },
    { path: "suggestions.list", message: "has at most 4 questions." },
    { path: "suggestions.nowhere", message: "screen \"nowhere\" doesn't exist." },
    { path: "suggestions.edit[0]", message: "is a question in plain words." },
    { path: "suggestions.sales[0]", message: "is at most 80 characters." }
  ]);
  assert.deepEqual(checkApp({ ...app(), brief: "  ", suggestions: ["Hi?"] }, tables), [
    { path: "brief", message: "is a few plain sentences: what the app's bot is for in this app and how it helps." },
    { path: "suggestions", message: "is { \"<screen>\": [\"A question people may ask there\"] }." }
  ]);
});

test("a go step that isn't { screen } says what it takes, never a screen called undefined", () => {
  const goes = (step) => {
    const broken = app();
    broken.screens.list.content[1].onRowClick = [step];
    return checkApp(broken, tables).filter((error) => error.path.startsWith("screens.list.content[1].onRowClick"));
  };
  const takes = 'is { "screen": "<key>" }, the screen it opens by its key (this app\'s: list, edit, sales), with params when that screen needs them.';
  assert.deepEqual(goes({ go: "edit" }), [{ path: "screens.list.content[1].onRowClick[0].go", message: takes }]);
  assert.deepEqual(goes({ go: { page: "edit" } }), [{ path: "screens.list.content[1].onRowClick[0].go", message: takes }]);
  assert.deepEqual(goes({ go: { screen: "nowhere" } }), [{ path: "screens.list.content[1].onRowClick[0].go.screen", message: 'screen "nowhere" doesn\'t exist.' }]);
});

// A screen value a step sets and the words a step celebrates with are formulas like any other (D-35): stored by field
// ids, so renaming a field reaches them, as it reaches a notice's words beside them.
test("a set step's value and a celebration name their fields by id when stored, so a rename reaches them", () => {
  const named = app();
  named.screens.edit.state = { greeted: { type: "string", default: "" } };
  named.screens.edit.content[1].buttons[0].do.splice(1, 0, { set: { state: "greeted", value: "=data.person.name" } }, { celebrate: '="Welcome " + form.name' });
  assert.deepEqual(checkApp(named, tables), []);
  const { definition, errors } = toIds(named, tables);
  assert.deepEqual(errors, []);
  const [, set, celebrate] = definition.screens.edit.content[1].buttons[0].do;
  assert.deepEqual([set.set.value, celebrate.celebrate], ["=data.person.f_name", '="Welcome " + form.f_name']);
  assert.deepEqual(toNames(definition, tables), named);
  const renamed = structuredClone(tables);
  renamed[0].fields[0].key = "full_name";
  const [, shownSet, shownCelebrate] = toNames(definition, renamed).screens.edit.content[1].buttons[0].do;
  assert.deepEqual([shownSet.set.value, shownCelebrate.celebrate], ["=data.person.full_name", '="Welcome " + form.full_name']);
});

// Cards, a gallery or a feed on a public screen (D-177's shown records) are refused, as a list is: their buttons and
// opens act on a home's records as its people do, and a visitor reads a table.
test("a public screen's cards are refused, whatever opening one does", () => {
  const definition = {
    home: "join",
    public: { home: "join", tables: { users: { can: ["list"], rows: "all", read: ["name"] } } },
    screens: {
      join: {
        public: true,
        data: { people: { from: "users" } },
        content: [{
          type: "cards",
          rows: "=data.people",
          title: "=row.name",
          empty: "No one yet.",
          onOpen: [{ askBot: { bot: "Otto", task: '="Call " + row.name' } }, { markObsolete: { record: "=row" } }]
        }]
      }
    }
  };
  assert.deepEqual(checkApp(definition, tables, { bots: ["Otto"] }), [
    { path: "screens.join.content[0]", message: "a cards part is for the home's people: a public screen can't have one yet; use a table." }
  ]);
});

// D-328: cards may carry buttons (Material 3's card actions), checked as a list item's trailing button is; up to five on
// the card (onCard), the rest in its menu.
test("a card's buttons are checked: their words, steps and showIf, and how many show on the card", () => {
  const cards = (extra) => {
    const definition = app();
    definition.screens.list.content[1] = { type: "cards", rows: "=data.people", title: "=row.name", empty: "No one yet.", ...extra };
    return checkApp(definition, tables);
  };
  const leave = [{ update: { record: "=row", set: { status: "On leave" } } }];
  assert.deepEqual(cards({ actions: [{ label: "On leave", icon: "add", do: leave, showIf: '=row.status == "Active"' }, { label: "Back", do: leave }], onCard: 1 }), []);
  assert.deepEqual(cards({ actions: [{ label: "On leave", do: leave, colour: "red" }], onCard: 2 }), [
    { path: "screens.list.content[1].onCard", message: "is how many of the buttons show on the card, 0 to 1; the rest are in its ⋮ menu." },
    { path: "screens.list.content[1].actions[0].colour", message: "a card's button has only label, icon, do, confirm, undo and showIf." }
  ]);
  assert.deepEqual(cards({ actions: [{ label: "On leave", do: [], showIf: "=row.nope" }] }), [
    { path: "screens.list.content[1].actions[0].showIf", message: 'users has no field "nope". Did you mean "name"?' },
    { path: "screens.list.content[1].actions[0].do", message: "needs at least one step, run on the card's record." }
  ]);
});


// Every step a public screen may run reads as a visitor (D-334's showing steps): what it copies, shares, opens,
// celebrates or sets is held to visitor access as a notify is, so a field visitors can't read is refused, not
// silently sent empty.
const S = "=data.person.status";
const address = `="https://example.com/" + ${S.slice(1)}`;
const SHOWING = [
  ["copy", { copy: S }],
  ["share.text", { share: { text: S } }],
  ["share.url", { share: { text: "Look", url: address } }],
  ["open", { open: address }],
  ["celebrate", { celebrate: S }],
  ["set.value", { set: { state: "seen", value: S } }]
];
for (const [place, step] of SHOWING) {
  test(`a public screen's ${place} can't read past visitor access`, () => {
    const definition = {
      home: "card",
      public: { home: "card", tables: { users: { can: ["get"], rows: "all", read: ["name"] } } },
      screens: {
        card: {
          public: true,
          params: { id: { type: "string" } },
          state: { seen: { type: "string", default: "" } },
          data: { person: { record: "users", id: "=params.id" } },
          content: [{ type: "button", label: "Pass it on", do: [step] }]
        }
      }
    };
    assert.deepEqual(checkApp(definition, tables).map((error) => `${error.path}: ${error.message}`), [
      `screens.card.content[0].do[0].${place}: visitors can't read users.status: add "status" to public.tables.users.read.`
    ]);
  });
}
