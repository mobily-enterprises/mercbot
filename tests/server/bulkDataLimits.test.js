import assert from "node:assert/strict";
import test from "node:test";
import { PAGE_MAX } from "../../packages/apps/src/shared/index.js";
import { BULK_LIMITS, commandDataHandler, createBulkData } from "../../packages/bots/src/server/bulkData.js";

// A bot's bulk actions at their real limits (D-183): an export reads at most 50,000 records, and a command's
// mercbot-data writes at most 20,000 rows across all its requests. The data gate is the edge here, a stand-in answering
// as the real one does (a page of records and the total, an import of every row it was given); the limits under test
// are the bulk actions' own, checked before the gate is asked to write.

// Contacts: one text field, as the registry gives a table.
const CONTACTS = Object.freeze({
  id: "21",
  key: "contacts",
  label: "Contacts",
  fields: [{ id: "f1", key: "name", label: "Name", type: "text", options: {} }]
});

/**
 * The bulk actions over a gate that holds `total` contacts and reads them PAGE_MAX at a time; `reads` lists each page
 * number read, `imports` the rows of each import written.
 */
function bulkOver(total) {
  const reads = [];
  const imports = [];
  const gate = {
    tableAs: async () => ({ table: CONTACTS }),
    canReach: async () => true,
    read: async (_context, tableId, { page }) => {
      assert.equal(tableId, CONTACTS.id);
      reads.push(page.number);
      const start = (page.number - 1) * page.size;
      const records = Array.from({ length: Math.max(0, Math.min(page.size, total - start)) }, (_value, index) => ({
        id: String(start + index + 1),
        f1: `Person ${start + index + 1}`
      }));
      return { records, total };
    },
    importRecords: async (_context, _tableId, records, { dryRun }) => {
      if (!dryRun) imports.push(records.length);
      return { imported: dryRun ? 0 : records.length, errors: [] };
    }
  };
  const bulk = createBulkData({ apps: { gate, registry: {}, catalog: { entries: () => [] } }, ctx: async () => ({ options: {} }), call: {} });
  return { bulk, reads, imports };
}

/** A CSV of `count` contacts under its header. */
const contactsCsv = (count, from = 1) => ["name", ...Array.from({ length: count }, (_value, index) => `Person ${from + index}`)].join("\n");

test("an export of more than 50,000 records is refused after its first page, saying to filter", async () => {
  const { bulk, reads } = bulkOver(BULK_LIMITS.exportRows + 1);
  await assert.rejects(bulk.exportCsv({ table: "contacts" }), {
    status: 400,
    message: "contacts has more than 50000 records: export them a part at a time, with a filter."
  });
  assert.deepEqual(reads, [1], "nothing past the page that told the total");
});

test("an export with a filter that matches more than 50,000 records says so of the filter", async () => {
  const { bulk } = bulkOver(BULK_LIMITS.exportRows + 1);
  await assert.rejects(bulk.exportCsv({ table: "contacts", where: 'name == "Ada"' }), {
    status: 400,
    message: "contacts has more than 50000 records matching that filter: export them a part at a time, with a filter."
  });
});

test("an export of exactly 50,000 records has every one, read a page at a time until a page comes short", async () => {
  const { bulk, reads } = bulkOver(BULK_LIMITS.exportRows);
  const exported = await bulk.exportCsv({ table: "contacts" });
  assert.equal(exported.rows, 50000);
  const lines = exported.csv.trimEnd().split("\n");
  assert.deepEqual([lines.length, lines[0], lines[1], lines.at(-1)], [50001, "id,name", "1,Person 1", "50000,Person 50000"]);
  // 250 full pages of 200, and the empty one after the last that ends the reading.
  assert.equal(PAGE_MAX, 200);
  assert.deepEqual(reads, Array.from({ length: 251 }, (_value, index) => index + 1));
});

test("a command's file of more rows than a command may write is refused whole, before anything is written", async () => {
  const { bulk, imports } = bulkOver(0);
  const handle = commandDataHandler(bulk);
  const refused = await handle({ method: "POST", path: "/tables/contacts/import", body: contactsCsv(20001) });
  assert.deepEqual(refused, {
    status: 429,
    json: { error: "This command may write 20000 more rows, and the file has 20001: run another command for the rest." }
  });
  assert.deepEqual(imports, [], "nothing was written");
});

test("the rows a command writes add up across its requests to 20,000, and past that nothing more is written", async () => {
  const { bulk, imports } = bulkOver(0);
  const handle = commandDataHandler(bulk);
  const importing = (count, from) => handle({ method: "POST", path: "/tables/contacts/import", body: contactsCsv(count, from) });
  assert.equal((await importing(10000, 1)).json.imported, 10000);
  assert.equal((await importing(9999, 10001)).json.imported, 9999);
  assert.deepEqual(await importing(2, 20000), {
    status: 429,
    json: { error: "This command may write 1 more rows, and the file has 2: run another command for the rest." }
  });
  assert.equal((await importing(1, 20000)).json.imported, 1);
  assert.deepEqual(await importing(1, 20001), {
    status: 429,
    json: { error: "This command may write 0 more rows, and the file has 1: run another command for the rest." }
  });
  assert.deepEqual(imports, [10000, 9999, 1]);
});
