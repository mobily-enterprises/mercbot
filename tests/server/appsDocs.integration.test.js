import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { createFileStore } from "../../packages/files/src/server/fileStore.js";
import { createScripts } from "../../packages/apps/src/server/scripts.js";

// A record's document (D-140): a button's script fills a template from an invoice and its lines and makes it a PDF in the
// invoice's file field, as a record's file goes on; a picture field takes none; where the office apps aren't, it says so.
// The PDF maker is a stand-in for the office apps (their sandbox isn't on a test machine).
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const MAKE = `async function main(input) {
  return docs.pdf({
    template: "<h1>Invoice {{number}}</h1><p>{{total}}</p>{{lines:invoice_lines:invoice:item,price}}",
    record: { table: "invoices", id: input.id },
    into: input.into || "document",
    name: "Invoice " + input.number
  });
}`;

/**
 * A home with invoices and their lines, and the published Invoices app whose button's script makes an invoice's PDF
 * (`press`); `pages` are the pages the office apps' stand-in made, and `installed(false)` takes them away.
 */
async function invoicesHome(context, slug) {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug });
  const dir = await mkdtemp(path.join(os.tmpdir(), "mercbot-docs-"));
  cleanup.after(() => rm(dir, { recursive: true, force: true }));
  const store = createFileStore({ root: "", fallback: dir, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  const pages = [];
  let installed = true;
  let scripts = null;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, {
    trustMs: Infinity,
    beforeSave: (...args) => scripts.beforeSave(...args),
    recordFiles: {
      write: store.writeRecordFile,
      remove: store.removeRecordFile,
      real: async (homeId, virtualPath) => (await store.existingFile(store.homePlace(homeId), virtualPath)).real,
      pdf: async (_homeId, html, target) => {
        if (!installed) throw new Error("Documents can't be made on this server: its office apps aren't installed.");
        pages.push(html);
        await writeFile(target, `%PDF-1.4 ${html.length}`);
      }
    }
  });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }), homeBots: async () => [] });
  cleanup.after(() => scripts.close());
  const owner = { type: "person", id: String(home.userId), name: "Pat" };
  const ctx = home.ctx(owner);
  await registry.createTable(owner, { key: "invoices", fields: [{ key: "number", type: "text" }, { key: "total", type: "money" }, { key: "document", type: "file" }, { key: "logo", type: "image" }] }, home.options);
  await registry.createTable(owner, { key: "invoice_lines", fields: [{ key: "item", type: "text" }, { key: "price", type: "money" }, { key: "invoice", type: "link", target: "invoices" }] }, home.options);
  const invoice = await gate.create(ctx, "invoices", { number: "INV-1", total: 125050 });
  const other = await gate.create(ctx, "invoices", { number: "INV-2", total: 100 });
  await gate.create(ctx, "invoice_lines", { item: "Desk", price: 120000, invoice: invoice.id });
  await gate.create(ctx, "invoice_lines", { item: "Lamp <LED>", price: 5050, invoice: invoice.id });
  await gate.create(ctx, "invoice_lines", { item: "Chair", price: 100, invoice: other.id });
  await apps.createApp(owner, { name: "Invoices" }, home.options);
  const saved = await scripts.save(owner, "invoices", {
    key: "make_pdf", kind: "action", summary: "Makes the invoice's PDF", code: MAKE,
    tests: [{ name: "makes", input: { id: "1", number: "INV-1" }, docs: { pdf: { file: { name: "Invoice INV-1.pdf", size: 9 } } }, expect: { file: { name: "Invoice INV-1.pdf", size: 9 } } }]
  }, home.options);
  assert.deepEqual(saved.errors, []);
  // A saved script is the draft's until it's published (D-139).
  await apps.publish(owner, "invoices", {}, home.options);
  const appId = (await apps.find("invoices", home.options)).id;
  const press = (input) => scripts.runNamed("action", appId, "make_pdf", input, { kind: "button" }, null, home.options);
  const setInstalled = (value) => {
    installed = value;
  };
  return { home, registry, gate, ctx, invoice, other, press, pages, setInstalled };
}

test("a button's script makes an invoice's PDF from it and its lines, into its file field", async (context) => {
  const { home, registry, gate, ctx, invoice, press, pages, setInstalled } = await invoicesHome(context, "apps-docs");
  const made = await press({ id: invoice.id, number: "INV-1" });
  assert.equal(made.file.name, "Invoice INV-1.pdf");
  const tables = await registry.loadTables(home.options);
  const documentId = tables.find((table) => table.key === "invoices").fields.find((field) => field.key === "document").id;
  const stored = (await gate.get(ctx, "invoices", invoice.id))[documentId];
  assert.deepEqual([stored.name, stored.type], ["Invoice INV-1.pdf", "application/pdf"]);
  assert.match(await readFile((await gate.recordFile(ctx, "invoices", invoice.id, "document")).real, "utf8"), /^%PDF-1\.4/u);
  assert.equal(pages.length, 1);
  assert.equal(pages[0].slice(pages[0].indexOf("<body>")), "<body><h1>Invoice INV-1</h1><p>1,250.50</p><table><thead><tr><th>Item</th><th>Price</th></tr></thead><tbody>" +
    "<tr><td>Desk</td><td>1,200.00</td></tr><tr><td>Lamp &#60;LED&#62;</td><td>50.50</td></tr></tbody></table></body></html>", "its own lines, escaped, never another invoice's");

  await assert.rejects(press({ id: invoice.id, number: "INV-1", into: "logo" }), /must be a picture/u, "a picture field takes no PDF");
  setInstalled(false);
  await assert.rejects(press({ id: invoice.id, number: "INV-1" }), /office apps aren't installed/u, "where documents can't be made, it says so");
});

// A PDF lists at most 200 of a record's lines: one with more is refused, saying how many it has and what the script can
// do instead, never made with the first 200 as if they were all of them.
test("a PDF of a record with 201 lines is refused, naming them, and one with 200 is made with all of them", async (context) => {
  const { home, registry, gate, ctx, other, press, pages } = await invoicesHome(context, "apps-docs-lines");
  const tables = await registry.loadTables(home.options);
  const fieldOf = (table, key) => tables.find((entry) => entry.key === table).fields.find((field) => field.key === key).id;
  const lines = (from, to) => Array.from({ length: to - from }, (_, index) => ({
    [fieldOf("invoice_lines", "item")]: `Item ${from + index + 1}`, [fieldOf("invoice_lines", "price")]: "1.00", [fieldOf("invoice_lines", "invoice")]: other.id
  }));
  // INV-2 has its Chair already: 199 more make 200.
  assert.deepEqual(await gate.importRecords(ctx, "invoice_lines", lines(0, 199)), { imported: 199, errors: [] });
  await press({ id: other.id, number: "INV-2" });
  assert.equal(pages.at(-1).match(/<tr><td>/gu).length, 200, "all 200 lines are on it");
  assert.deepEqual(await gate.importRecords(ctx, "invoice_lines", lines(199, 200)), { imported: 1, errors: [] });
  await assert.rejects(press({ id: other.id, number: "INV-2" }), {
    message: "Something went wrong in “Makes the invoice's PDF”: Error: This invoices record has 201 invoice_lines, and a PDF lists at most 200 of them: give the PDF fewer lines (split the record), or write their totals in the template instead of each line."
  });
  assert.equal(pages.length, 1, "no PDF is made with some of the lines");
});

const READ = `async function main(input) {
  const read = await docs.text({ record: { table: "books", id: input.id }, field: "file" });
  return { name: read.name, start: read.text.slice(0, 24), chars: read.text.length, more: read.more };
}`;

// A record's file read as text (D-143): a button's script reads a book's text file as it is, a PDF through the office
// apps, and is told why a file of another kind can't be read; past 1,000,000 characters it gets the start and `more`.
// The office apps' reader is a stand-in (their sandbox isn't on a test machine).
test("a button's script reads a record's file as text: plain text as it is, a PDF through the office apps", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-docs-text" });
  const dir = await mkdtemp(path.join(os.tmpdir(), "mercbot-docs-text-"));
  cleanup.after(() => rm(dir, { recursive: true, force: true }));
  const store = createFileStore({ root: "", fallback: dir, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  let scripts = null;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, {
    trustMs: Infinity,
    beforeSave: (...args) => scripts.beforeSave(...args),
    recordFiles: {
      write: store.writeRecordFile,
      remove: store.removeRecordFile,
      real: async (homeId, virtualPath) => (await store.existingFile(store.homePlace(homeId), virtualPath)).real,
      text: async (_homeId, virtualPath) => (virtualPath.endsWith(".pdf") ? `Chapter 1. Seeds, from ${path.basename(virtualPath)}` : null)
    }
  });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }), homeBots: async () => [] });
  cleanup.after(() => scripts.close());
  const owner = { type: "person", id: String(home.userId), name: "Pat" };
  const ctx = home.ctx(owner);
  await registry.createTable(owner, { key: "books", fields: [{ key: "title", type: "text" }, { key: "file", type: "file" }] }, home.options);
  const withFile = async (name, content) => {
    const book = await gate.create(ctx, "books", { title: name });
    const source = path.join(dir, name);
    await writeFile(source, content);
    await gate.attachFile(ctx, "books", book.id, "file", { source, name, type: "" });
    return book.id;
  };
  await apps.createApp(owner, { name: "Library" }, home.options);
  const saved = await scripts.save(owner, "library", {
    key: "read", kind: "action", summary: "Reads the book", code: READ,
    tests: [{ name: "reads", input: { id: "1" }, docs: { text: { name: "a.txt", text: "Hello", more: false } }, expect: { name: "a.txt", start: "Hello", chars: 5, more: false } }]
  }, home.options);
  assert.deepEqual(saved.errors, []);
  await apps.publish(owner, "library", {}, home.options);
  const appId = (await apps.find("library", home.options)).id;
  const press = async (id) => scripts.runNamed("action", appId, "read", { id }, { kind: "button" }, null, home.options);

  assert.deepEqual(await press(await withFile("garden.txt", "Plants need light. They grow.")), { name: "garden.txt", start: "Plants need light. They ", chars: 29, more: false });
  assert.deepEqual(await press(await withFile("garden.pdf", "%PDF-1.4")), { name: "garden.pdf", start: "Chapter 1. Seeds, from g", chars: 33, more: false });
  await assert.rejects(press(await withFile("garden.zip", "PK")), /garden\.zip can't be read as text here: give it as a text, Word or PDF file/u);
  assert.deepEqual(await press(await withFile("long.md", "a".repeat(1000005))), { name: "long.md", start: "a".repeat(24), chars: 1000000, more: true });
});
