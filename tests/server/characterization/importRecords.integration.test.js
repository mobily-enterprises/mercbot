import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { connectTestDatabase } from "../../support/testDatabase.mjs";
import { createTables, dropTables } from "./harness.mjs";
import { bootServer, serverQueriesDuring, signUp } from "./http.mjs";
import { forget, seedHome } from "./seed.mjs";

// A spreadsheet import through its route (D-35): every row is checked and one bad row means nothing is written, the
// errors name the sheet's rows, a dry run writes nothing, link columns resolve by title, a file of up to 10,000 rows goes
// in one request and each imported record gets its own audit entry. The tables come from harness.mjs (only the Builder's tools make them).

// Before the port (da/port-baseline at e442972, 08 Nov) an import sent 70 statements for 10 rows and 1,020 for 200; it
// now sends a fixed number whatever its rows. The server trusts a home's cached tables for 5 s
// (packages/apps/src/server/registry.js TRUST_MS), so each measured import comes just after a dry run that warms them,
// with the clock held still from the dry run to the measurement, so a slow machine never lets the cache lapse between.

let app;
let knex;
let pat;
let home;
let dealsId;
let field;
let ana;

before(async () => {
  knex = await connectTestDatabase();
  app = await bootServer();
  pat = await signUp(app, knex, "pat");
  home = await seedHome(knex, pat.id);
  await createTables(knex, home.id, { type: "person", id: pat.id, name: "Pat" }, [
    { key: "contacts", fields: [{ key: "name", type: "text", required: true }] },
    {
      key: "deals",
      fields: [
        { key: "title", type: "text", required: true },
        { key: "amount", type: "money" },
        { key: "contact", type: "link", target: "contacts" }
      ]
    }
  ]);
  const tables = await pat.get(`${home.url}/app-data/tables`);
  assert.equal(tables.status, 200, JSON.stringify(tables.body));
  const deals = tables.body.tables.find((table) => table.key === "deals");
  dealsId = deals.id;
  field = (key) => deals.fields.find((entry) => entry.key === key).id;
  const created = await pat.post(`${home.url}/app-data/tables/contacts/records`, { values: { name: "Ana" } });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  ana = String(created.body.id);
});

after(async () => {
  await app?.close();
  if (home) await dropTables(knex, home.id);
  await forget(knex, [home], [pat]);
  await knex?.destroy();
});

/** A sheet row, keyed by field id as the page sends it. */
const row = (title, amount = "", contact = "") => ({ [field("title")]: title, [field("amount")]: amount, [field("contact")]: contact });
const importRows = (rows, options = {}) => pat.post(`${home.url}/app-data/tables/deals/import`, { rows, file: "deals.csv", ...options });

async function total() {
  const answer = await pat.get(`${home.url}/app-data/tables/deals/records?size=1`);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  return answer.body.total;
}

const audited = (file) =>
  knex("audit_events").where({ workspace_id: home.id, table_id: dealsId, action: "create" }).whereRaw("via->>'file' = ?", [file]);

test("a dry run checks every row and writes nothing", async () => {
  const had = await total();
  const answer = await importRows([row("One", "12.50"), row("Two", "3")], { dryRun: true, file: "dry.csv" });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.deepEqual(answer.body, { imported: 0, errors: [] });
  assert.equal(await total(), had);
  assert.equal((await audited("dry.csv")).length, 0);
});

test("one bad row means nothing is written, and the errors name the sheet's rows", async () => {
  const had = await total();
  const answer = await importRows([row("Good", "1"), row("", "5"), row("Bad amount", "x")], { firstRow: 2, file: "bad.csv" });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(answer.body.imported, 0);
  assert.deepEqual(answer.body.errors, [
    { row: 3, message: "Title is required." },
    { row: 4, message: "Amount: must be an amount like 12.50." }
  ], "the sheet's rows 3 and 4, each in the words a person reads");
  assert.equal(await total(), had, "nothing was written");
  assert.equal((await audited("bad.csv")).length, 0);
});

test("a link column resolves by its target's title, and takes a record's id too", async () => {
  const answer = await importRows([row("By title", "", " ana "), row("By id", "", ana)], { file: "links.csv" });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.deepEqual(answer.body, { imported: 2, errors: [] });
  const read = await pat.get(`${home.url}/app-data/tables/deals/records?size=200`);
  assert.equal(read.status, 200, JSON.stringify(read.body));
  for (const title of ["By title", "By id"]) {
    const record = read.body.records.find((entry) => entry[field("title")] === title);
    assert.ok(record, `${title} was imported`);
    assert.equal(String(record[field("contact")]?.id), ana, `${title} links to Ana`);
  }
});

test("1,200 rows import in one request, each with its own audit entry", async () => {
  const had = await total();
  const rows = Array.from({ length: 1200 }, (_, index) => row(`Deal ${index + 1}`, "12.50"));
  const answer = await importRows(rows, { file: "twelve-hundred.csv" });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.deepEqual(answer.body, { imported: 1200, errors: [] });
  assert.equal(await total(), had + 1200);
  const audit = await audited("twelve-hundred.csv");
  assert.equal(audit.length, 1200, "one audit entry per record");
  assert.ok(audit.every((entry) => entry.via?.kind === "import" && entry.via?.file === "twelve-hundred.csv"), "each one via the import");
  assert.equal(new Set(audit.map((entry) => String(entry.record_id))).size, 1200, "each for its own record");
});

test("a file of 10,000 rows is taken in one request, past the server's usual 1 MB a body; 10,001 are refused", async () => {
  const had = await total();
  // Titles of 120 characters: about 2 MB of rows.
  const rows = Array.from({ length: 10000 }, (_, index) => row(`Deal ${String(index + 1).padStart(5, "0")} ${"x".repeat(110)}`, "1"));
  const checked = await importRows(rows, { dryRun: true, file: "ten-thousand.csv" });
  assert.equal(checked.status, 200, JSON.stringify(checked.body));
  assert.deepEqual(checked.body, { imported: 0, errors: [] });

  const tooMany = await importRows([...rows, row("Deal 10001", "1")], { file: "too-many.csv" });
  assert.equal(tooMany.status, 400, JSON.stringify(tooMany.body));
  assert.deepEqual([tooMany.body.code, tooMany.body.params, tooMany.body.error], [
    "apps_import_too_many",
    { max: 10000 },
    "An import takes at most 10,000 rows: split the file into smaller ones."
  ]);
  assert.equal(await total(), had, "nothing of either was written");
});

test("an import through its route sends the same statements for 10 rows as for 200", async (context) => {
  const measured = async (count, file) => {
    const rows = Array.from({ length: count }, (_, index) => row(`${file} ${index + 1}`, "1", "Ana"));
    // A dry run first warms the server's caches, its cached tables among them, just before the measured import, on a
    // clock held still (the server runs in this process), so the tables are still trusted however long the two take.
    context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    let answer = null;
    let statements;
    try {
      assert.equal((await importRows(rows, { dryRun: true, file })).status, 200);
      statements = await serverQueriesDuring(async () => {
        answer = await importRows(rows, { file });
      });
    } finally {
      context.mock.timers.reset();
    }
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.deepEqual(answer.body, { imported: count, errors: [] });
    assert.ok(statements > 0, "the server's statements were counted");
    return statements;
  };
  const ten = await measured(10, "ten.csv");
  const twoHundred = await measured(200, "two-hundred.csv");
  context.diagnostic(`import statements: 10 rows ${ten}, 200 rows ${twoHundred}`);
  assert.equal(twoHundred, ten, `200 rows took ${twoHundred} statements, 10 rows ${ten}`);
});
