import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { appsHome, appsParts, holdRegistryClock, startAppsOnce } from "../support/appsHome.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// A sequence field (D-334) numbers each new record of its table in order, from its start, with its prefix and padding
// ("INV-1001"): the data gate takes the number from the field's counter row, locked in the create's own transaction, so
// two records made at once, on two servers, never get the same one. Nobody sets or changes a number. A refused create
// takes none (its transaction is undone, the counter's change with it); gaps are allowed, duplicates never. A draft's
// practice copy numbers on from the home's records without taking the home's numbers. Each test makes its own home on
// the file's started features.

let shared;
before(async () => {
  shared = await startAppsOnce();
});
after(() => shared.stop());

const person = (home) => ({ type: "person", id: home.userId, name: "Pat" });

/** A new home with one table, its fields by key, and the values its records got in field `key`. */
async function homeWith(context, table) {
  const home = await appsHome(context, { shared, slug: "apps-sequence" });
  const made = await home.apps.registry.createTable(person(home), table, home.options);
  const field = (key) => made.fields.find((entry) => entry.key === key);
  const numbers = (records, key = "number") => records.map((record) => record[field(key).id]);
  return { home, table: made, field, numbers, ctx: home.ctx(person(home)) };
}

const invoices = { key: "invoices", fields: [{ key: "number", type: "sequence", prefix: "INV-", start: 1001 }, { key: "customer", type: "text" }] };

test("a sequence field numbers new records in order from its start, with its prefix", async (context) => {
  const { home, numbers, ctx } = await homeWith(context, invoices);
  const made = [];
  for (const customer of ["Ann", "Ben", "Cal"]) made.push(await home.apps.gate.create(ctx, "invoices", { customer }));
  assert.deepEqual(numbers(made), ["INV-1001", "INV-1002", "INV-1003"]);
});

test("a sequence field pads its number with zeros to its width", async (context) => {
  const { home, numbers, ctx } = await homeWith(context, { key: "quotes", fields: [{ key: "number", type: "sequence", prefix: "Q", start: 7, pad: 4 }] });
  const made = [await home.apps.gate.create(ctx, "quotes", {}), await home.apps.gate.create(ctx, "quotes", {})];
  assert.deepEqual(numbers(made), ["Q0007", "Q0008"]);
});

test("a sequence field stored without a prefix, a start or a width numbers from 1", async (context) => {
  const { home, field, numbers, ctx } = await homeWith(context, { key: "tickets", fields: [{ key: "number", type: "sequence" }] });
  assert.deepEqual(field("number").options, {}, "the field's options as an earlier release stored them: none");
  const made = [await home.apps.gate.create(ctx, "tickets", {}), await home.apps.gate.create(ctx, "tickets", {})];
  assert.deepEqual(numbers(made), ["1", "2"]);
});

test("two records made at once on two servers get different numbers", async (context) => {
  const { home, numbers, ctx } = await homeWith(context, invoices);
  const other = appsParts(home, { context });
  // Each create opens its own transaction, on a connection of its own: both ask for the counter's first number at once.
  const made = await Promise.all([home.apps.gate.create(ctx, "invoices", { customer: "Ann" }), other.gate.create(ctx, "invoices", { customer: "Ben" })]);
  assert.deepEqual(numbers(made).sort(), ["INV-1001", "INV-1002"]);
});

test("a record's number can't be set when it's made, nor changed afterwards", async (context) => {
  const { home, numbers, ctx } = await homeWith(context, invoices);
  const fixed = { code: "apps_field_sequence", message: "Number is numbered by the app as each record is made, so it can't be set." };
  await assert.rejects(home.apps.gate.create(ctx, "invoices", { number: "INV-1", customer: "Ann" }), fixed);
  const made = await home.apps.gate.create(ctx, "invoices", { customer: "Ann" });
  await assert.rejects(home.apps.gate.update(ctx, "invoices", made.id, { number: "INV-9" }), fixed);
  assert.deepEqual(numbers([await home.apps.gate.get(ctx, "invoices", made.id)]), ["INV-1001"]);
});

test("a refused create takes no number: the next record gets it", async (context) => {
  const { home, numbers, ctx } = await homeWith(context, { ...invoices, fields: [...invoices.fields, { key: "code", type: "text", unique: true }] });
  const first = await home.apps.gate.create(ctx, "invoices", { code: "A" });
  // Refused by the database in the create's own transaction, after its number was taken.
  await assert.rejects(home.apps.gate.create(ctx, "invoices", { code: "a" }), { code: "apps_value_unique_taken" });
  const next = await home.apps.gate.create(ctx, "invoices", { code: "B" });
  assert.deepEqual(numbers([first, next]), ["INV-1001", "INV-1002"]);
});

test("many records made at once are numbered in their order, in the same statements for 3 as for 100", async (context) => {
  holdRegistryClock(context);
  const { home, numbers, ctx } = await homeWith(context, invoices);
  const customers = (count) => Array.from({ length: count }, (_, index) => ({ customer: `Customer ${index + 1}` }));
  // The field's first record makes its counter, and the home's record store is built: neither is counted below.
  await home.apps.gate.create(ctx, "invoices", { customer: "First" });
  let made = [];
  const statements = [
    await queriesDuring(home.knex, async () => (made = await home.apps.gate.createMany(ctx, "invoices", customers(3)))),
    await queriesDuring(home.knex, async () => (made = await home.apps.gate.createMany(ctx, "invoices", customers(100))))
  ];
  assert.equal(statements[0], statements[1], `statements for 3 invoices and for 100: ${statements}`);
  assert.deepEqual(numbers(made), Array.from({ length: 100 }, (_, index) => `INV-${1005 + index}`));
});

test("an import numbers its rows in order, and a number column of the sheet is left out", async (context) => {
  const { home, field, numbers, ctx } = await homeWith(context, invoices);
  const row = (customer, number) => ({ [field("customer").id]: customer, [field("number").id]: number });
  assert.deepEqual(await home.apps.gate.importRecords(ctx, "invoices", [row("Ann", "INV-7"), row("Ben", "")]), { imported: 2, errors: [] });
  const { records } = await home.apps.gate.read(ctx, "invoices", { sort: [{ field: field("customer").id }] });
  assert.deepEqual(numbers(records), ["INV-1001", "INV-1002"]);
});

test("a practice copy numbers on from the home's records without taking the home's numbers, and starts again once emptied", async (context) => {
  const { home, numbers, ctx } = await homeWith(context, invoices);
  await home.apps.gate.create(ctx, "invoices", { customer: "Ann" });
  const copy = home.apps.practices.forTest(await home.apps.registry.loadTables(home.options), home.options);
  context.after(() => copy.drop());
  const practised = await home.apps.gate.create({ ...ctx, practice: copy.practice() }, "invoices", { customer: "Ben" });
  const live = await home.apps.gate.create(ctx, "invoices", { customer: "Cal" });
  assert.deepEqual(numbers([practised, live]), ["INV-1002", "INV-1002"]);
  await copy.empty();
  const again = await home.apps.gate.create({ ...ctx, practice: copy.practice() }, "invoices", { customer: "Dee" });
  assert.deepEqual(numbers([again]), ["INV-1003"], "an emptied copy numbers on from the home's records as they are now");
});

/** A new home's attempt to make a table whose only field is the sequence `field`, and nothing made. */
async function refusedSequence(context, field) {
  const home = await appsHome(context, { shared, slug: "apps-sequence" });
  const attempt = home.apps.registry.createTable(person(home), { key: "bad", fields: [{ key: "number", type: "sequence", ...field }] }, home.options);
  return { home, attempt };
}

test("a sequence field with a check of a typed field is refused: the app numbers each record itself", async (context) => {
  for (const check of ["required", "unique"]) {
    const { attempt } = await refusedSequence(context, { [check]: true });
    await assert.rejects(attempt, { code: "apps_sequence_invalid", message: `A sequence field can't have ${check}: the app numbers each record itself.` });
  }
  for (const check of ["min", "max"]) {
    const { attempt } = await refusedSequence(context, { [check]: 5 });
    await assert.rejects(attempt, { code: "apps_sequence_invalid", message: `A sequence field can't have ${check}: the app numbers each record itself.` });
  }
  const { attempt } = await refusedSequence(context, { pattern: "^INV" });
  await assert.rejects(attempt, { code: "apps_sequence_invalid", message: "A sequence field can't have pattern: the app numbers each record itself." });
});

test("a sequence field's prefix is at most 20 characters", async (context) => {
  const { attempt } = await refusedSequence(context, { prefix: "x".repeat(21) });
  await assert.rejects(attempt, { code: "apps_sequence_invalid", message: "A sequence field has a prefix of at most 20 characters." });
});

test("a sequence field's width is a whole number from 0 to 12", async (context) => {
  for (const pad of [13, 2.5, -1]) {
    const { attempt } = await refusedSequence(context, { pad });
    await assert.rejects(attempt, { code: "apps_sequence_invalid", message: "A sequence field has a pad that is a whole number from 0 to 12." }, `pad ${pad}`);
  }
});

test("a sequence field's start is a whole number from 0 to 1,000,000,000,000", async (context) => {
  for (const start of [10 ** 12 + 1, "ten"]) {
    const { attempt } = await refusedSequence(context, { start });
    await assert.rejects(attempt, { code: "apps_sequence_invalid", message: "A sequence field has a start that is a whole number from 0 to 1,000,000,000,000." }, `start ${start}`);
  }
});

test("a sequence field can't be calculated or a roll-up", async (context) => {
  for (const workedOut of [{ formula: "=1" }, { options: { rollup: { link: "x", field: "y", fn: "sum" } } }]) {
    const { attempt } = await refusedSequence(context, workedOut);
    await assert.rejects(attempt, { code: "apps_sequence_worked_out", message: "A sequence field is numbered by the app, so it can't be calculated or a roll-up." });
  }
});
