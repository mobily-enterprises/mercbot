import assert from "node:assert/strict";
import test from "node:test";
import { createScriptDocs } from "../../packages/apps/src/server/scriptDocs.js";
import { createHomeZone } from "../../packages/apps/src/server/homeZone.js";

// A script's PDF shows its record's money in the home's currency whatever started the script: a timetable's or a watch's
// run works in no home's zone of its own, so the PDF's page is filled in the home's. The home's settings and the data
// gate are stand-ins: an invoice of one money field, the home's currency the euro.
const INVOICES = { id: "t_inv", key: "invoices", fields: [{ id: "f_total", key: "total", label: "Total", type: "money", options: {} }, { id: "f_pdf", key: "pdf", label: "PDF", type: "file", options: {} }] };

test("a PDF a timetable's script makes shows money in the home's currency", async () => {
  const pages = [];
  const gate = {
    tableFor: async () => ({ table: INVOICES }),
    get: async (_ctx, _table, id) => ({ id, f_total: 1250 }),
    makeDocument: async (_ctx, _table, _id, _field, html) => (pages.push(html), { f_pdf: { name: "invoice.pdf", size: 100 } })
  };
  const appSettings = { query: async () => ({ records: [{ timeZone: null, currency: "EUR" }] }) };
  const homeZone = createHomeZone({ resources: { appSettings, auditEvents: {} } });
  const docs = createScriptDocs({ gate, homeZone }).forRun({ options: { context: { workspace: { id: "3" } } }, via: { script: "monthly_invoice" } });
  await docs("pdf", [{ template: "<p>{{total}}</p>", record: { table: "invoices", id: "5" }, into: "pdf", name: "invoice" }]);
  // One page, its body the template filled in exactly (the head and style around it are scriptDocs' own).
  assert.deepEqual(pages.map((page) => /<body>(.*)<\/body>/su.exec(page)?.[1]), ["<p>€12.50</p>"]);
});
