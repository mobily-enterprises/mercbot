import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { toIds, toNames } from "../../packages/apps/src/shared/definitions.js";
import { expandLines } from "../../packages/apps/src/shared/lines.js";
import { field } from "../support/appFields.mjs";

// Line items (D-140): one part stands for a list of the shown record's child records with Edit and Remove, an add form
// linked to the record and an edit dialog; the save check names what a lines part needs, and names and ids translate.
const tables = [
  { id: "t_inv", key: "invoices", label: "Invoices", obsolete: false, titleFieldId: "f_no", fields: [field("f_no", "number", "text"), field("f_client", "client", "text")] },
  {
    id: "t_lines",
    key: "invoice_lines",
    label: "Invoice lines",
    obsolete: false,
    titleFieldId: "f_item",
    fields: [field("f_item", "item", "text"), field("f_qty", "quantity", "number"), field("f_price", "price", "money"), field("f_of", "invoice", "link", { target: "t_inv" })]
  }
];
const lines = (extra = {}) => ({
  type: "lines",
  label: "Lines",
  record: "=data.invoice",
  table: "invoice_lines",
  link: "invoice",
  columns: [{ label: "Item", value: "=row.item" }, { label: "Qty", value: "=string(row.quantity)" }],
  fields: ["item", "quantity", "price"],
  ...extra
});
const app = (part = lines(), extra = {}) => ({
  home: "invoice",
  screens: {
    invoice: {
      params: { id: { type: "string" } },
      data: { invoice: { record: "invoices", id: "=params.id" } },
      content: [{ type: "text", value: "=data.invoice.number" }, part],
      ...extra
    }
  }
});

test("a lines part stands for a linked list with Edit and Remove, Add line opening an add form's dialog, and an edit dialog", () => {
  const screen = expandLines(app().screens.invoice);
  assert.deepEqual(screen.data.lines_1, { from: "invoice_lines", where: "=invoice == params.id" });
  assert.deepEqual(screen.data.line_1, { record: "invoice_lines", id: "=state.line_1" });
  assert.deepEqual(screen.state.line_1, { type: "string", default: "" });
  const [label, list, addLine, add, dialog] = screen.content[1].content;
  assert.equal(label.value, "Lines");
  assert.equal(list.rows, "=data.lines_1");
  assert.deepEqual(list.rowActions.map((action) => action.do), [
    [{ set: { state: "line_1", value: "=row.id" } }, { openDialog: "line_1" }],
    [{ markObsolete: { record: "=row" } }, { notify: "Line removed." }]
  ]);
  // The add form sits in its own dialog, opened by Add line, as a screen's forms do beside a list people change (D-167).
  assert.deepEqual(addLine.do, [{ openDialog: "line_add_1" }]);
  assert.deepEqual([add.type, add.key, add.content[0].table], ["dialog", "line_add_1", "invoice_lines"]);
  assert.deepEqual(add.content[0].buttons[0].do, [
    { create: { table: "invoice_lines", values: "=form.values", preset: { invoice: "=params.id" } } },
    { closeDialog: "line_add_1" }
  ]);
  assert.equal(dialog.content[0].record, "=data.line_1");
  assert.deepEqual(expandLines(app(lines({ add: false })).screens.invoice).content[1].content.map((part) => part.type), ["text", "table", "dialog"]);
  // A preset (a shared list's kind) is given to every new line, besides its link, which always wins.
  const preset = expandLines(app(lines({ preset: { kind: "shopping", invoice: "=1" } })).screens.invoice).content[1].content[3].content[0];
  assert.deepEqual(preset.buttons[0].do[0].create.preset, { kind: "shopping", invoice: "=params.id" });
  const plain = app().screens.invoice;
  delete plain.content[1];
  assert.equal(expandLines(plain), plain, "a screen without lines comes back as it is");
});

const errors = (definition) => checkApp(definition, tables).map((error) => [error.path, error.message]);
const at = "screens.invoice.content[1]";

test("a lines part with its record, table, link and fields passes the save check", () => {
  assert.deepEqual(checkApp(app(), tables), []);
});

// Beside line items, a record page's action keeps its Undo (D-334): writing the lines out leaves the screen's other parts
// as the record piece made them, so the check still knows the bar's Undo for the one a record page makes.
test("a record page's action with its Undo passes the save check beside a lines part", () => {
  const record = {
    type: "record",
    from: "invoices",
    name: "invoice",
    title: "=row.number",
    edit: false,
    actions: [{ label: "Clear client", icon: "close", do: [{ update: { record: "=row", set: { client: "" } } }], undo: [{ update: { record: "=row", set: { client: "Acme" } } }] }]
  };
  const definition = app(lines({ record: "=data.invoice" }));
  definition.screens.invoice.content.unshift(record);
  assert.deepEqual(checkApp(definition, tables), []);
});

test("a lines part's wrong record, link, fields or table is refused, saying what it needs", () => {
  assert.deepEqual(errors(app(lines({ record: "=data.nope" }))), [
    [`${at}.record`, 'must be "=data.<query>" naming one of this screen\'s single-record queries, such as one with "id": "=params.id".'],
    [`${at}.record`, "No such key: nope"]
  ]);
  assert.deepEqual(errors(app(lines({ link: "item" }))), [[`${at}.link`, "must be a link field of invoice_lines pointing at invoices, the shown record's table."]]);
  assert.deepEqual(errors(app(lines({ fields: ["item", "invoice"] }))), [[`${at}.fields[1]`, "invoice links each line to the record: it's set by itself, so leave it out."]]);
  assert.deepEqual(errors(app(lines({ table: "nope" }))), [
    [`${at}.table`, 'there is no table "nope".'],
    [`${at}.table`, "needs an existing table: the one its lines are records of."]
  ]);
});

test("a lines part on a public screen is refused", () => {
  assert.deepEqual(errors(app(lines(), { public: true })).filter(([path]) => path === at), [[at, "line items are for the home's people: a public screen can't have them."]]);
});

test("a lines part's table, link and fields are stored by ids and come back by names", () => {
  const { definition, errors } = toIds(app(), tables);
  assert.deepEqual(errors, []);
  const part = definition.screens.invoice.content[1];
  assert.deepEqual([part.table, part.link, part.fields, part.columns[0].value], ["t_lines", "f_of", ["f_item", "f_qty", "f_price"], "=row.f_item"]);
  const back = toNames(definition, tables).screens.invoice.content[1];
  assert.deepEqual([back.table, back.link, back.fields, back.columns[0].value], ["invoice_lines", "invoice", ["item", "quantity", "price"], "=row.item"]);
});
