import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { toIds, toNames } from "../../packages/apps/src/shared/definitions.js";
import { appGuide } from "../../packages/apps/src/shared/appGuide.js";
import { createRuntime } from "../../packages/apps/src/server/runtime.js";
import { createTrial } from "../../packages/apps/src/server/trial.js";
import { field } from "../support/appFields.mjs";

// A dialog opened from a row with that row (D-334): { "openDialog": { "key": "edit", "row": "=row" } } opens it, and its
// parts see `row`, the row it was opened from, as the row's own parts do, with no screen value holding the row's id. The
// save check takes it only in a row's steps, the screen's runtime answers the row with the dialog it opens and runs the
// dialog's buttons on that row, and the older string form ({ "openDialog": "edit" }) works as it did. The gate is a
// stand-in holding one item, and keeping what it was asked to change.
const ITEMS = { id: "t_items", key: "items", label: "Items", obsolete: false, titleFieldId: "f_name", fields: [field("f_name", "name", "text"), field("f_qty", "qty", "number")] };
const SHOPS = { id: "t_shops", key: "shops", label: "Shops", obsolete: false, fields: [field("f_title", "title", "text")] };
const TABLES = [ITEMS, SHOPS];
const OPEN = { openDialog: { key: "edit", row: "=row" } };
const DIALOG = {
  type: "dialog",
  key: "edit",
  title: "=row.name",
  content: [
    { type: "text", value: "=\"Left: \" + string(row.qty)" },
    { type: "button", label: "Use one", do: [{ update: { record: "=row", set: { qty: "=row.qty - 1.0" } } }, { closeDialog: "edit" }] }
  ]
};
const screenWith = (opens, extra = {}) => ({
  data: { all: { from: "items" }, ...extra.data },
  content: [{ type: "list", rows: "=data.all", title: "=row.name", onOpen: [opens], empty: "No items." }, DIALOG, ...(extra.content || [])]
});
const one = (screen) => ({ home: "a", screens: { a: screen } });
const problems = (definition) => checkApp(definition, TABLES).map((error) => [error.path, error.message]);

test("a dialog opened from a row with its row is sound, its parts reading the row and changing it", () => {
  assert.deepEqual(problems(one(screenWith(OPEN))), []);
});

test("a dialog opened with a string, as before, is sound", () => {
  const screen = { data: { all: { from: "items" } }, content: [{ type: "list", rows: "=data.all", title: "=row.name", onOpen: [{ openDialog: "more" }], empty: "No items." }, { type: "dialog", key: "more", title: "More", content: [{ type: "text", value: "Hi" }] }] };
  assert.deepEqual(problems(one(screen)), []);
});

test("opening a dialog with a row outside a row's steps is refused", () => {
  const fab = { type: "fab", label: "Add an item", icon: "add", do: [OPEN] };
  assert.deepEqual(problems(one({ data: { all: { from: "items" } }, content: [fab, { ...DIALOG, content: [{ type: "text", value: "Hi" }], title: "Edit" }] })), [
    ["screens.a.content[0].do[0].openDialog.row", "a dialog opens with its row only from a row's steps: a list's, a table's, cards' or a board's row of a table's records."]
  ]);
});

test("a dialog's row other than \"=row\" is refused", () => {
  assert.deepEqual(problems(one(screenWith({ openDialog: { key: "edit", row: "=row.id" } }))).filter(([path]) => path.endsWith("openDialog.row")), [
    ["screens.a.content[0].onOpen[0].openDialog.row", 'is "=row", the row the step is on.']
  ]);
});

test("an openDialog setting other than key and row is refused", () => {
  assert.deepEqual(problems(one(screenWith({ openDialog: { key: "edit", row: "=row", size: "big" } }))), [
    ["screens.a.content[0].onOpen[0].openDialog.size", "openDialog has only key and row."]
  ]);
});

test("opening a dialog the screen doesn't have, with a row, is refused", () => {
  assert.deepEqual(problems(one(screenWith({ openDialog: { key: "gone", row: "=row" } }))).filter(([path]) => path.endsWith("openDialog")), [
    ["screens.a.content[0].onOpen[0].openDialog", 'there is no dialog "gone" on this screen.']
  ]);
});

test("a dialog opened with its row and elsewhere without it is refused where the row is missing", () => {
  const button = { type: "button", label: "Edit", do: [{ openDialog: "edit" }] };
  assert.deepEqual(problems(one(screenWith(OPEN, { content: [button] }))), [
    ["screens.a.content[2].do[0].openDialog", 'the dialog "edit" opens with its row elsewhere: open it with its row here too, { "openDialog": { "key": "edit", "row": "=row" } }.']
  ]);
});

test("a dialog opened with rows of two tables is refused at the second", () => {
  const shops = { type: "list", rows: "=data.shops", title: "=row.title", onOpen: [OPEN], empty: "No shops." };
  assert.deepEqual(problems(one(screenWith(OPEN, { data: { shops: { from: "shops" } }, content: [shops] }))), [
    ["screens.a.content[2].onOpen[0].openDialog.row", 'the dialog "edit" opens with a row of items elsewhere: open it from rows of one table.']
  ]);
});

test("a dialog's row formulas are stored by field ids of the opening row's table, and shown by names", () => {
  const { definition, errors } = toIds(one(screenWith(OPEN)), TABLES);
  assert.deepEqual(errors, []);
  const stored = definition.screens.a.content[1];
  assert.deepEqual([stored.title, stored.content[0].value, stored.content[1].do[0].update.set], ["=row.f_name", "=\"Left: \" + string(row.f_qty)", { f_qty: "=row.f_qty - 1.0" }]);
  assert.deepEqual(toNames(definition, TABLES).screens.a.content[1], DIALOG);
});

test("the app's guide says a row's step opens its dialog with the row", () => {
  assert.match(appGuide({ name: "Pantry", definition: one(screenWith(OPEN)), tables: TABLES }), /opens the dialog edit with its row/u);
});

function runtimeOn(screen) {
  const changed = [];
  const gate = {
    withTransaction: async (_ctx, work) => work(null),
    get: async () => ({ id: "7", f_name: "Rice", f_qty: 3 }),
    update: async (_ctx, _table, id, values) => changed.push([id, values])
  };
  const runtime = createRuntime({
    apps: { get: async () => ({ app: { id: "a_1", slug: "pantry", name: "Pantry", kind: "app" }, version: { id: "v_1", draft: false }, definition: one(screen), tables: TABLES }) },
    gate,
    scripts: { functionsFor: async () => [] },
    practices: {}
  });
  const press = (path, row) => runtime.action({ options: {}, actor: { type: "person", id: "1", name: "Pat" } }, { slug: "pantry", version: "live", screen: "a", path, row });
  return { changed, press };
}

test("a row's step opening its dialog with the row answers the dialog with that row, as the screen shows rows", async () => {
  const { press } = runtimeOn(screenWith(OPEN));
  assert.deepEqual((await press("content/0/onOpen", "7")).effects, [{ openDialog: "edit", row: { id: "7", obsolete: false, name: "Rice", qty: 3 } }]);
});

test("a row's step opening its dialog with a string answers the dialog alone, as before", async () => {
  const { press } = runtimeOn(screenWith({ openDialog: "edit" }));
  assert.deepEqual((await press("content/0/onOpen", "7")).effects, [{ openDialog: "edit" }]);
});

test("a button in a dialog opened with its row runs its steps on that row", async () => {
  const { changed, press } = runtimeOn(screenWith(OPEN));
  assert.deepEqual((await press("content/1/content/1/do", "7")).effects, [{ closeDialog: "edit" }]);
  assert.deepEqual(changed, [["7", { qty: 2 }]]);
});

test("a button in a dialog opened with its row, pressed without one, is refused", async () => {
  const { press } = runtimeOn(screenWith(OPEN));
  await assert.rejects(press("content/1/content/1/do", null), { statusCode: 400, code: "apps_form_row_missing", message: "Which row?" });
});

test("a tryout describes a dialog opened with its row as its list's first row shows it", async () => {
  const runtime = { query: async () => ({ records: [{ id: "7", name: "Rice", qty: 3 }], total: 1 }), action: async () => ({ effects: [] }) };
  const trial = createTrial({ apps: {}, runtime, scripts: {} });
  const prepared = { version: { draft: true }, definition: { home: "a", screens: { a: screenWith(OPEN) } }, tables: TABLES, functions: undefined };
  const { shown } = await trial.tryScreen({ options: {} }, { slug: "pantry" }, { prepared });
  assert.deepEqual(shown.parts.find((part) => part.dialog === "edit"), {
    dialog: "edit",
    row: { from: "all", id: "7" },
    title: "Rice",
    parts: [{ text: "Left: 3" }, { button: "Use one", press: "content/1/content/1/do" }]
  });
});
