import assert from "node:assert/strict";
import test from "node:test";
import { createScriptDocs, fillTemplate, templatePlaces } from "../../packages/apps/src/server/scriptDocs.js";

// A record's document (D-140): a template's places, filled from the record as screens show its values, escaped, with
// its line items as a table, in a whole page.
const field = (id, key, type, options = {}) => ({ id, key, label: key[0].toUpperCase() + key.slice(1), type, options, obsolete: false });
const invoices = { id: "t_inv", key: "invoices", label: "Invoices", fields: [field("f_no", "number", "text"), field("f_total", "total", "money"), field("f_due", "due", "date"), field("f_to", "client", "text")] };
const lines = { id: "t_lines", key: "invoice_lines", label: "Lines", fields: [field("f_item", "item", "text"), field("f_price", "price", "money"), field("f_of", "invoice", "link", { target: "t_inv" })] };

test("a template's places: fields and line items; anything else is refused with the form it takes", () => {
  assert.deepEqual(templatePlaces("<h1>{{ number }}</h1>{{lines:invoice_lines:invoice:item, price}}"), [
    { kind: "field", key: "number" },
    { kind: "lines", table: "invoice_lines", link: "invoice", fields: ["item", "price"] }
  ]);
  assert.throws(() => templatePlaces("{{lines:invoice_lines}}"), {
    message: "{{lines:invoice_lines}} is {{lines:table:link:field,field}}, e.g. {{lines:invoice_lines:invoice:item,quantity,price}}"
  });
});

test("a lines place's table and link are read whatever their spaces, as its key is", () => {
  assert.deepEqual(templatePlaces("{{lines: invoice_lines : invoice :item}}"), [
    { kind: "lines", table: "invoice_lines", link: "invoice", fields: ["item"] }
  ]);
});

test("filled from the record as screens show it, escaped, with its lines as a table, in a whole page", () => {
  const record = { id: "1", f_no: "INV-7", f_total: 125050, f_due: "2026-12-01", f_to: "Bolt & <Sons>" };
  const rows = new Map([["lines:invoice_lines:invoice:item,price", { table: lines, records: [{ id: "9", f_item: "Desk", f_price: 120000 }, { id: "10", f_item: "Lamp", f_price: 5050 }] }]]);
  const page = fillTemplate("<h1>Invoice {{number}}</h1><p>To {{client}}, due {{due}}: {{total}}</p>{{lines:invoice_lines:invoice:item, price}}", invoices, record, rows);
  assert.match(page, /^<!doctype html><html><head><meta charset="utf-8"><style>/u);
  assert.equal(page.slice(page.indexOf("<body>")), "<body><h1>Invoice INV-7</h1><p>To Bolt &#38; &#60;Sons&#62;, due 1 Dec 2026: 1,250.50</p>" +
    "<table><thead><tr><th>Item</th><th>Price</th></tr></thead><tbody><tr><td>Desk</td><td>1,200.00</td></tr><tr><td>Lamp</td><td>50.50</td></tr></tbody></table>" +
    "</body></html>", "escaped, a date and an amount as screens show them, and the lines as a table");
  assert.throws(() => fillTemplate("{{nope}}", invoices, record), { message: "invoices has no field \"nope\" (its fields: number, total, due, client)" });
  assert.equal(fillTemplate("<html><body>{{number}}</body></html>", invoices, record), "<html><body>INV-7</body></html>", "a whole page stays as it is");
});

test("a document prints a moment in the home's time zone, whatever the server's", async () => {
  const events = { id: "t_ev", key: "events", label: "Events", fields: [field("f_name", "name", "text"), field("f_at", "starts", "datetime"), field("f_doc", "doc", "file")] };
  let printed = null;
  const gate = {
    tableFor: async () => ({ table: events }),
    get: async () => ({ id: "1", f_name: "Launch", f_at: "2026-12-03T22:30:00.000Z" }),
    makeDocument: async (_ctx, _table, _id, _field, html) => {
      printed = html;
      return { f_doc: { name: "launch.pdf", size: 9 } };
    }
  };
  const docs = createScriptDocs({ gate, homeZone: { zoneOf: async () => "Australia/Sydney", inHomeZone: (_options, work) => work() } }).forRun({ options: {}, via: { script: "print" } });
  assert.deepEqual(await docs("pdf", [{ template: "<p>{{name}} starts {{starts}}</p>", record: { table: "events", id: "1" }, into: "doc", name: "launch" }]), { file: { name: "launch.pdf", size: 9 } });
  assert.equal(printed.slice(printed.indexOf("<body>")), "<body><p>Launch starts 4 Dec 2026, 09:30</p></body></html>", "22:30 UTC is 09:30 the next day in Sydney");
});
