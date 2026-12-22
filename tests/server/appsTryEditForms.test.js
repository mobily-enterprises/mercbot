import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { createRuntime } from "../../packages/apps/src/server/runtime.js";
import { createTrial } from "../../packages/apps/src/server/trial.js";
import { field } from "../support/appFields.mjs";

// An edit form in a dialog a row opens, saved in a tryout (D-71) with the row the Builder names, as a person saves it on
// the screen: a row's Edit sets the screen value naming its record and opens the dialog, so the tryout's Save runs on
// that row's record, a lines part's Edit line (lines.js) as a dialog the Builder writes. The tryout and the runtime are
// the real ones; the gate is a stand-in holding a few records, and keeping what it was asked to change.
const ROOMS = { id: "t_rooms", key: "rooms", label: "Rooms", obsolete: false, titleFieldId: "f_name", fields: [field("f_name", "name", "text"), field("f_beds", "beds", "number")] };
const INVOICES = { id: "t_invoices", key: "invoices", label: "Invoices", obsolete: false, titleFieldId: "f_number", fields: [field("f_number", "number", "text")] };
const LINES = {
  id: "t_lines",
  key: "invoice_lines",
  label: "Invoice lines",
  obsolete: false,
  titleFieldId: "f_item",
  fields: [field("f_item", "item", "text"), field("f_qty", "qty", "number"), field("f_invoice", "invoice", "link", { target: "t_invoices" })]
};
const TABLES = [ROOMS, INVOICES, LINES];
const RECORDS = {
  t_rooms: [{ id: "7", f_name: "Garden room", f_beds: 2 }],
  t_invoices: [{ id: "3", f_number: "INV-3" }],
  t_lines: [{ id: "12", f_item: "Paint", f_qty: 1, f_invoice: "3" }]
};

/** A booking screen: the rooms, each with Edit, which names the room in a screen value and opens its edit dialog. */
const BOOKING = {
  state: { editing: { type: "string", default: "" } },
  data: { all: { from: "rooms" }, room: { record: "rooms", id: "=state.editing" } },
  content: [
    {
      type: "list",
      rows: "=data.all",
      title: "=row.name",
      trailing: { button: { label: "Edit", icon: "edit", do: [{ set: { state: "editing", value: "=row.id" } }, { openDialog: "edit_room" }] } },
      empty: "No rooms."
    },
    {
      type: "dialog",
      key: "edit_room",
      title: "Edit room",
      content: [{
        type: "form",
        record: "=data.room",
        fields: ["name", "beds"],
        buttons: [{ type: "button", label: "Save", do: [{ update: { record: "=data.room", set: "=form.values" } }, { closeDialog: "edit_room" }] }]
      }]
    }
  ]
};

/** An invoice's page with its lines (D-140). */
const INVOICE = {
  params: { id: { type: "string" } },
  data: { invoice: { record: "invoices", id: "=params.id" } },
  content: [{ type: "lines", record: "=data.invoice", table: "invoice_lines", link: "invoice", columns: [{ label: "Item", value: "=row.item" }], fields: ["item", "qty"], label: "Lines" }]
};

/** A tryout of a draft of `screens` on a stand-in gate; `changed` holds each update it was asked for. */
function tryingOn(screens) {
  const changed = [];
  const gate = {
    withTransaction: async (_ctx, work) => work(null),
    get: async (_ctx, tableId, id) => structuredClone(RECORDS[tableId].find((record) => record.id === id)),
    read: async (_ctx, tableId) => ({ records: structuredClone(RECORDS[tableId]), total: RECORDS[tableId].length }),
    update: async (_ctx, tableId, id, values) => changed.push([tableId, id, values])
  };
  const definition = { home: Object.keys(screens)[0], screens };
  const practice = { changes: [], simulated: [] };
  const prepared = { app: { id: "a_1", slug: "stay", name: "Stay", kind: "app" }, version: { id: "v_1", draft: true }, definition, tables: TABLES, functions: undefined, practice };
  const runtime = createRuntime({ apps: { get: async () => prepared }, gate, scripts: { functionsFor: async () => [] }, practices: {} });
  const trial = createTrial({ apps: {}, runtime, scripts: {} });
  const ctx = { options: {}, actor: { type: "person", id: "1", name: "Pat" } };
  return { changed, tryScreen: (ask) => trial.tryScreen(ctx, { slug: "stay", ...ask }, { prepared }) };
}

test("the booking and invoice screens are sound", () => {
  const problems = (screen) => checkApp({ home: "a", screens: { a: screen } }, TABLES).map((error) => [error.path, error.message]);
  assert.deepEqual([problems(BOOKING), problems(INVOICE)], [[], []]);
});

test("a tryout saves a dialog's edit form on the row named, as the row's Edit opened it", async () => {
  const { changed, tryScreen } = tryingOn({ rooms: BOOKING });
  const { pressed } = await tryScreen({ screen: "rooms", press: "Save", row: "7", values: { beds: 3 } });
  assert.deepEqual(pressed, { button: "Save", ok: true, saved: [], effects: [{ closeDialog: "edit_room" }] });
  assert.deepEqual(changed, [["t_rooms", "7", { beds: 3 }]]);
});

test("a tryout saves a lines part's edited line on the row named, as its Edit opened it", async () => {
  const { changed, tryScreen } = tryingOn({ invoice: INVOICE });
  const { pressed } = await tryScreen({ screen: "invoice", params: { id: "3" }, press: "Save", row: "12", values: { qty: 5 } });
  assert.deepEqual(pressed, { button: "Save", ok: true, saved: [], effects: [{ closeDialog: "line_1" }] });
  assert.deepEqual(changed, [["t_lines", "12", { qty: 5 }]]);
});

