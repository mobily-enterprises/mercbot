import assert from "node:assert/strict";
import test from "node:test";
import { createScriptDocs } from "../../packages/apps/src/server/scriptDocs.js";

// Scripts' documents (D-140, D-143): `docs.pdf` and `docs.text`, at most 3 of each a run; what each takes, refused in the
// words the script's error carries; and a draft's preview, which makes no PDF and notes the one it would have made. The
// data gate is a stand-in: an invoice of one field, kept as it was asked.
const INVOICES = { id: "t_inv", key: "invoices", fields: [{ id: "f_number", key: "number", label: "Number", type: "text", options: {} }, { id: "f_pdf", key: "pdf", label: "PDF", type: "file", options: {} }] };

function docsOnStandIns(ctx = {}) {
  const asked = [];
  const gate = {
    tableFor: async () => ({ table: INVOICES }),
    get: async (_ctx, _table, id) => ({ id, f_number: "INV-7" }),
    read: async () => ({ records: [], total: 0 }),
    makeDocument: async (...args) => (asked.push(["makeDocument", ...args.slice(1)]), { f_pdf: { name: "invoice.pdf", size: 100 } }),
    recordFileText: async (...args) => (asked.push(["recordFileText", ...args.slice(1, 4)]), { text: "words", more: false })
  };
  const docs = createScriptDocs({ gate, homeZone: { zoneOf: async () => "UTC", inHomeZone: (_options, work) => work() } }).forRun({ options: {}, via: { script: "make_pdf" }, ...ctx });
  return { docs, asked };
}
const PDF = { template: "<p>{{number}}</p>", record: { table: "invoices", id: "5" }, into: "pdf", name: "invoice" };

test("a run makes at most 3 PDFs: the 4th is refused", async () => {
  const { docs, asked } = docsOnStandIns();
  for (let made = 0; made < 3; made += 1) await docs("pdf", [PDF]);
  await assert.rejects(docs("pdf", [PDF]), { message: "at most 3 docs.pdf a run" });
  assert.equal(asked.length, 3);
});

test("a run reads at most 3 files as text: the 4th is refused", async () => {
  const { docs, asked } = docsOnStandIns();
  const read = { record: { table: "invoices", id: "5" }, field: "pdf" };
  for (let made = 0; made < 3; made += 1) assert.deepEqual(await docs("text", [read]), { text: "words", more: false });
  await assert.rejects(docs("text", [read]), { message: "at most 3 docs.text a run" });
  assert.deepEqual(asked, Array(3).fill(["recordFileText", "invoices", "5", "pdf"]));
});

test("a PDF's template is 1 to 20,000 characters: an empty one and a longer one are refused", async () => {
  const { docs } = docsOnStandIns();
  await assert.rejects(docs("pdf", [{ ...PDF, template: "  " }]), { message: "the template is 1 to 20000 characters" });
  await assert.rejects(docs("pdf", [{ ...PDF, template: "x".repeat(20001) }]), { message: "the template is 1 to 20000 characters" });
});

test("a PDF's record is { table, id }: one without its id is refused", async () => {
  const { docs } = docsOnStandIns();
  await assert.rejects(docs("pdf", [{ ...PDF, record: { table: "invoices" } }]), { message: "record is { table, id }: the record the document is of" });
});

test("a PDF goes into a file field's name or { table, id, field }: one without its field is refused", async () => {
  const { docs } = docsOnStandIns();
  const words = "into is a file field of the record (its name), or { table, id, field }";
  await assert.rejects(docs("pdf", [{ ...PDF, into: undefined }]), { message: words });
  await assert.rejects(docs("pdf", [{ ...PDF, into: { table: "invoices", id: "5" } }]), { message: words });
});

test("a PDF into { table, id, field } is made into that record's field", async () => {
  const { docs, asked } = docsOnStandIns();
  assert.deepEqual(await docs("pdf", [{ ...PDF, into: { table: "invoices", id: "6", field: "pdf" } }]), { file: { name: "invoice.pdf", size: 100 } });
  assert.deepEqual(asked.map((entry) => entry.slice(0, 4)), [["makeDocument", "invoices", "6", "pdf"]]);
});

test("reading a file as text without its record or field is refused", async () => {
  const { docs } = docsOnStandIns();
  const words = "docs.text takes { record: { table, id }, field }: the record and its file field";
  await assert.rejects(docs("text", [{ record: { table: "invoices", id: "5" } }]), { message: words });
  await assert.rejects(docs("text", [{ field: "pdf" }]), { message: words });
});

test("a docs call that isn't pdf or text is refused, naming it", async () => {
  const { docs } = docsOnStandIns();
  await assert.rejects(docs("word", [{}]), { message: "docs has no word" });
});

test("a draft's preview makes no PDF and notes the one it would have made", async () => {
  const practice = { simulated: [] };
  const { docs, asked } = docsOnStandIns({ practice });
  assert.deepEqual(await docs("pdf", [{ ...PDF, name: "Invoice 7" }]), { simulated: true });
  assert.deepEqual(practice.simulated, [{ docs: { pdf: "Invoice 7.pdf" }, script: "make_pdf" }]);
  assert.deepEqual(asked, []);
});
