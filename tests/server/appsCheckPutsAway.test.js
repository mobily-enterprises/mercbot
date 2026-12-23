import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { field } from "../support/appFields.mjs";

// Putting a record away (the save check, Material 3): wherever it is (a button, a table's row action, a list row's
// trailing button or ⋮ menu item, a swipe, a card's button), it asks first (`confirm`, where the action takes one) or
// offers Undo (its own `undo`, or a `notify` step, whose snackbar offers Undo for a removal, D-232; a swipe's own
// snackbar says what it did, so only its `undo` counts). One that does neither is refused, saying how to do either. A list row's menu item takes `confirm`, the question in words or a
// formula of the row. A records piece's own Remove and a line's Remove say "Removed." with Undo, so they pass.
const tables = [
  { id: "t_items", key: "items", label: "Items", obsolete: false, fields: [field("f_name", "name", "text", { required: true }), field("f_qty", "qty", "number"), field("f_price", "price", "money")] },
  { id: "t_inv", key: "invoices", label: "Invoices", obsolete: false, fields: [field("f_no", "number", "text")] },
  { id: "t_lines", key: "invoice_lines", label: "Invoice lines", obsolete: false, fields: [field("f_item", "item", "text"), field("f_of", "invoice", "link", { target: "t_inv" })] }
];
const messages = (definition) => checkApp(definition, tables).map((error) => `${error.path}: ${error.message}`);
const screenOf = (content, extra = {}) => ({ home: "a", screens: { a: { data: { all: { from: "items" } }, content, ...extra } } });
const away = [{ markObsolete: { record: "=row" } }];
const list = (trailing, extra = {}) => ({ type: "list", rows: "=data.all", title: "=row.name", empty: "No items yet.", trailing, ...extra });
const table = (extra) => ({ type: "table", rows: "=data.all", columns: [{ label: "Item", value: "=row.name" }, { label: "Qty", value: "=row.qty" }, { label: "Price", value: "=row.price" }], empty: "No items yet.", ...extra });
const ASK_OR_UNDO = 'puts a record away, so it asks first or offers Undo: give it "confirm", such as "Remove this item?", or a "notify" step that runs whenever it does (in the same steps, or after the "if" holding it), such as { "notify": "Removed." }, whose snackbar offers Undo.';
const SWIPE = 'puts a record away, so it offers Undo: give it "undo" steps that bring the record back, or make it a row\'s button or menu item that asks first ("confirm").';
const UNDO_OR_SAY = 'puts a record away, so it offers Undo: give it "undo" steps that bring it back, or a "notify" step that runs whenever it does (in the same steps, or after the "if" holding it), such as { "notify": "Removed." }, whose snackbar offers Undo.';
const CONFIRM_WORDS = 'is the question asked first, in words or a formula, such as "Remove this item?".';
const NEVER_ASKS = 'puts a record away at a tap, which can\'t ask first: use a button or ⋮ menu item with "confirm" for it, such as { "type": "button", "label": "Remove", "confirm": "Remove this item?", "do": [its steps] }.';
const item = { data: { item: { record: "items", id: "=params.id" } }, params: { id: { type: "string" } } };
const removeButton = (extra) => ({ type: "button", label: "Remove", do: [{ markObsolete: { record: "=data.item" } }], ...extra });
const removing = (then, after = []) => [{ if: { when: "=true", then, else: [{ notify: "Kept." }] } }, ...after];

test("a button that puts a record away and asks first, or says so with Undo, is accepted", () => {
  const item = { data: { item: { record: "items", id: "=params.id" } }, params: { id: { type: "string" } } };
  assert.deepEqual(messages(screenOf([{ type: "button", label: "Remove", confirm: "Remove this item?", do: [{ markObsolete: { record: "=data.item" } }] }], item)), []);
  assert.deepEqual(messages(screenOf([{ type: "button", label: "Remove", do: [{ markObsolete: { record: "=data.item" } }, { notify: "Removed." }] }], item)), []);
});

test("a button that puts a record away without asking or Undo is refused", () => {
  const item = { data: { item: { record: "items", id: "=params.id" } }, params: { id: { type: "string" } } };
  assert.deepEqual(messages(screenOf([{ type: "button", label: "Remove", do: [{ markObsolete: { record: "=data.item" } }] }], item)), [`screens.a.content[0].confirm: ${ASK_OR_UNDO}`]);
});

test("a button whose confirm is empty or not words is refused: it would never ask", () => {
  for (const confirm of ["", "   ", false, 0]) {
    assert.deepEqual(messages(screenOf([removeButton({ confirm })], item)), [`screens.a.content[0].confirm: ${CONFIRM_WORDS}`]);
  }
});

test("a button putting a record away in an if's branch, its notify in the other branch, is refused", () => {
  assert.deepEqual(messages(screenOf([removeButton({ do: removing([{ markObsolete: { record: "=data.item" } }]) })], item)), [`screens.a.content[0].confirm: ${ASK_OR_UNDO}`]);
});

test("a button putting a record away in an if's branch, its notify in the same branch, is accepted", () => {
  assert.deepEqual(messages(screenOf([removeButton({ do: removing([{ markObsolete: { record: "=data.item" } }, { notify: "Removed." }]) })], item)), []);
});

test("a button putting a record away in an if's branch, its notify after the if, is accepted", () => {
  assert.deepEqual(messages(screenOf([removeButton({ do: removing([{ markObsolete: { record: "=data.item" } }], [{ notify: "Done." }]) })], item)), []);
});

test("a button putting a record away in an if's branch, its notify before the if, is refused", () => {
  assert.deepEqual(messages(screenOf([removeButton({ do: [{ notify: "Removing." }, ...removing([{ markObsolete: { record: "=data.item" } }])] })], item)), [`screens.a.content[0].confirm: ${ASK_OR_UNDO}`]);
});

test("a table's row action that puts a record away without asking or Undo is refused", () => {
  assert.deepEqual(messages(screenOf([table({ rowActions: [{ type: "button", label: "Remove", do: away }] })])), [`screens.a.content[0].rowActions[0].confirm: ${ASK_OR_UNDO}`]);
});

test("a list row's menu item that puts a record away without asking or Undo is refused", () => {
  assert.deepEqual(messages(screenOf([list({ menu: [{ label: "Remove", icon: "close", do: away }] })])), [`screens.a.content[0].trailing.menu[0].confirm: ${ASK_OR_UNDO}`]);
});

test("a list row's menu item that asks first, in words or a formula of the row, is accepted", () => {
  assert.deepEqual(messages(screenOf([list({ menu: [{ label: "Remove", icon: "close", confirm: "Remove this item?", do: away }] })])), []);
  assert.deepEqual(messages(screenOf([list({ menu: [{ label: "Remove", icon: "close", confirm: "=\"Remove \" + row.name + \"?\"", do: away }] })])), []);
});

test("a list row's menu item whose confirm isn't words is refused", () => {
  assert.deepEqual(messages(screenOf([list({ menu: [{ label: "Remove", confirm: true, do: away }] })])), [
    'screens.a.content[0].trailing.menu[0].confirm: is the question asked first, in words or a formula of the row, such as "Remove this item?".'
  ]);
});

test("a list row's trailing button that puts a record away without Undo is refused", () => {
  assert.deepEqual(messages(screenOf([list({ button: { label: "Remove", icon: "close", do: away } })])), [`screens.a.content[0].trailing.button.undo: ${UNDO_OR_SAY}`]);
});

test("a swipe that puts a record away without Undo is refused", () => {
  assert.deepEqual(messages(screenOf([list(undefined, { swipe: { label: "Remove", do: away } })])), [`screens.a.content[0].swipe.undo: ${SWIPE}`]);
});

test("a swipe that puts a record away and only says so is refused: its own snackbar offers no Undo", () => {
  assert.deepEqual(messages(screenOf([list(undefined, { swipe: { label: "Remove", do: [...away, { notify: "Removed." }] } })])), [`screens.a.content[0].swipe.undo: ${SWIPE}`]);
});

test("a records piece's Remove and a line's Remove, which say so with Undo, are accepted", () => {
  const records = { type: "records", kind: "list", from: "items", name: "item", title: "=row.name", empty: "Nothing yet.", remove: true };
  assert.deepEqual(messages({ home: "list", screens: { list: { content: [records] } } }), []);
  const lines = { type: "lines", record: "=data.invoice", table: "invoice_lines", link: "invoice", columns: [{ label: "Item", value: "=row.item" }], fields: ["item"] };
  assert.deepEqual(messages({ home: "a", screens: { a: { params: { id: { type: "string" } }, data: { invoice: { record: "invoices", id: "=params.id" } }, content: [lines] } } }), []);
});

// Where a tap can't ask first (a table's row, a list's item, a board's card, a FAB, chips, an input's Enter or save, a row's switch),
// putting a record away is refused, saying to use a button or menu item that asks.
test("a table's row tap that puts a record away is refused", () => {
  assert.deepEqual(messages(screenOf([table({ onRowClick: away })])), [`screens.a.content[0].onRowClick: ${NEVER_ASKS}`]);
});

test("a list item's open that puts a record away is refused", () => {
  assert.deepEqual(messages(screenOf([list(undefined, { onOpen: away })])), [`screens.a.content[0].onOpen: ${NEVER_ASKS}`]);
});

test("a FAB that puts a record away is refused", () => {
  assert.deepEqual(messages(screenOf([{ type: "fab", label: "Clear", icon: "close", do: [{ markObsolete: { record: "=data.item" } }, { notify: "Removed." }] }], item)), [`screens.a.content[0].do: ${NEVER_ASKS}`]);
});

test("chips that put a record away are refused", () => {
  assert.deepEqual(messages(screenOf([{ type: "chips", rows: "=data.all", label: "=row.name", selected: "=row.qty > 0", do: away }])), [`screens.a.content[0].do: ${NEVER_ASKS}`]);
});

test("an input whose Enter or save puts a record away is refused", () => {
  const adds = [{ create: { table: "items", values: { name: "=input.value" } } }, { markObsolete: { record: "=data.item" } }];
  const saves = [{ update: { record: "=data.item", set: { name: "=input.value" } } }, { markObsolete: { record: "=data.item" } }];
  assert.deepEqual(messages(screenOf([{ type: "input", label: "Name", onEnter: adds }], item)), [`screens.a.content[0].onEnter: ${NEVER_ASKS}`]);
  assert.deepEqual(messages(screenOf([{ type: "input", label: "Name", value: "=data.item.name", onSave: saves }], item)), [`screens.a.content[0].onSave: ${NEVER_ASKS}`]);
});

test("a row's switch that puts a record away, flipped or undone, is refused", () => {
  const flip = (extra) => list({ switch: { checked: "=row.qty > 0", do: [{ update: { record: "=row", set: { qty: 1 } } }], undo: [{ update: { record: "=row", set: { qty: 0 } } }], ...extra } });
  assert.deepEqual(messages(screenOf([flip({ do: away })])), [`screens.a.content[0].trailing.switch.do: ${NEVER_ASKS}`]);
  assert.deepEqual(messages(screenOf([flip({ undo: away })])), [`screens.a.content[0].trailing.switch.undo: ${NEVER_ASKS}`]);
});

test("a board card's tap that puts a record away is refused", () => {
  const tabled = [...tables, { id: "t_jobs", key: "jobs", label: "Jobs", obsolete: false, fields: [field("j_name", "name", "text"), field("j_stage", "stage", "choice", { choices: ["New", "Done"] })] }];
  const board = { type: "board", rows: "=data.jobs", groupBy: "stage", title: "=row.name", onClick: [...away, { notify: "Removed." }] };
  const definition = { home: "a", screens: { a: { data: { jobs: { from: "jobs" } }, content: [board] } } };
  assert.deepEqual(checkApp(definition, tabled).map((error) => `${error.path}: ${error.message}`), [`screens.a.content[0].onClick: ${NEVER_ASKS}`]);
});
