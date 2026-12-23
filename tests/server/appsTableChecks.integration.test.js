import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { tableChecksByNames } from "../../packages/apps/src/shared/tableChecks.js";
import { appsHome, holdRegistryClock, startAppsOnce } from "../support/appsHome.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// A table's checks (D-334): rules across its fields, each a formula of the record as it is saved that refuses the save
// in the table's own words when it is true, kept by the data gate on every save, whoever makes it (a form, an import, a
// many-record write, a script's run). A table without checks, as every one stored before them, saves as it always did.
// Each test makes its own home on the file's started features.

let shared;
before(async () => {
  shared = await startAppsOnce();
});
after(() => shared.stop());

const ENDS_FIRST = { when: "=ends != \"\" && ends < starts", message: "A booking ends on or after the day it starts." };

/** Bookings, which end on or after the day they start. */
const BOOKINGS = {
  key: "bookings",
  fields: [{ key: "guest", type: "text" }, { key: "starts", type: "date" }, { key: "ends", type: "date" }],
  checks: [ENDS_FIRST]
};

/** A refusal as a person meets it: its status, code and the words they read. */
const refusal = async (work) => {
  const error = await work.then(() => null, (caught) => caught);
  assert.ok(error, "refused");
  return { status: error.status, code: error.code, message: error.message };
};

/** A new home with `table`: its member's ctx, the gate and the table's fields by key. */
async function homeWith(context, table = BOOKINGS) {
  const home = await appsHome(context, { shared, slug: "apps-table-checks" });
  const actor = { type: "person", id: home.userId, name: "Pat" };
  const made = await home.apps.registry.createTable(actor, table, home.options);
  const field = (key) => made.fields.find((entry) => entry.key === key).id;
  return { home, actor, made, ctx: home.ctx(actor), gate: home.apps.gate, field };
}

const BEFORE_START = { status: 422, code: "apps_table_check_failed", message: "A booking ends on or after the day it starts." };

test("a new record that ends before it starts is refused in the table's own words", async (context) => {
  const { ctx, gate } = await homeWith(context);
  assert.deepEqual(await refusal(gate.create(ctx, "bookings", { guest: "Ada", starts: "2027-03-10", ends: "2027-03-08" })), BEFORE_START);
  assert.equal(await gate.count(ctx, "bookings"), 0);
});

test("a record that passes its table's checks saves", async (context) => {
  const { ctx, gate, field } = await homeWith(context);
  const booking = await gate.create(ctx, "bookings", { guest: "Ada", starts: "2027-03-10", ends: "2027-03-10" });
  assert.deepEqual([booking[field("starts")], booking[field("ends")]], ["2027-03-10", "2027-03-10"]);
});

test("a change is checked against the record as it is saved, and a refused one leaves it as it was", async (context) => {
  const { ctx, gate, field } = await homeWith(context);
  const booking = await gate.create(ctx, "bookings", { guest: "Ada", starts: "2027-03-10", ends: "2027-03-12" });
  // Only the start changes: the end it is checked against is the record's own.
  assert.deepEqual(await refusal(gate.update(ctx, "bookings", booking.id, { starts: "2027-03-14" })), BEFORE_START);
  assert.equal((await gate.get(ctx, "bookings", booking.id))[field("starts")], "2027-03-10");
});

test("an import's rows are held to the table's checks, naming each row refused", async (context) => {
  const { ctx, gate, field } = await homeWith(context);
  const row = (guest, starts, ends) => ({ [field("guest")]: guest, [field("starts")]: starts, [field("ends")]: ends });
  const rows = [row("Ada", "2027-03-10", "2027-03-11"), row("Bea", "2027-03-10", "2027-03-09"), row("Cy", "2027-04-02", "2027-04-01")];
  assert.deepEqual(await gate.importRecords(ctx, "bookings", rows), {
    imported: 0,
    errors: [{ row: 3, message: BEFORE_START.message }, { row: 4, message: BEFORE_START.message }]
  });
  assert.equal(await gate.count(ctx, "bookings"), 0);
});

test("a many-record write is held to the table's checks", async (context) => {
  const { ctx, gate } = await homeWith(context);
  const work = gate.createMany(ctx, "bookings", [{ guest: "Ada", starts: "2027-03-10", ends: "2027-03-11" }, { guest: "Bea", starts: "2027-03-10", ends: "2027-03-01" }]);
  assert.deepEqual(await refusal(work), BEFORE_START);
  assert.equal(await gate.count(ctx, "bookings"), 0);
});

test("checking an import of 10 rows and 300 sends the same statements", async (context) => {
  holdRegistryClock(context);
  const { home, ctx, gate, field } = await homeWith(context);
  const sheet = (count) => Array.from({ length: count }, (_, index) => ({
    [field("guest")]: `Guest ${index}`, [field("starts")]: "2027-03-10", [field("ends")]: "2027-03-11"
  }));
  // The home's tables and its time zone, each kept for a while once read, read before the counts.
  await gate.importRecords({ ...ctx }, "bookings", sheet(1), { dryRun: true });
  const few = await queriesDuring(home.knex, () => gate.importRecords({ ...ctx }, "bookings", sheet(10), { dryRun: true }));
  const many = await queriesDuring(home.knex, () => gate.importRecords({ ...ctx }, "bookings", sheet(300), { dryRun: true }));
  assert.equal(many, few, `a 300-row check took ${many} statements, a 10-row one ${few}`);
});

test("a table without checks saves any record, as before", async (context) => {
  const { home, ctx, gate, field } = await homeWith(context, { key: "bookings", fields: BOOKINGS.fields });
  const booking = await gate.create(ctx, "bookings", { guest: "Ada", starts: "2027-03-10", ends: "2027-03-08" });
  assert.equal(booking[field("ends")], "2027-03-08");
  const [table] = await home.apps.registry.loadTables(home.options);
  assert.deepEqual(tableChecksByNames(table), []);
});

test("a table's checks are stored by field ids, shown by names, and follow a field's rename", async (context) => {
  const { home, actor, ctx, gate, field } = await homeWith(context);
  const [stored] = await home.apps.registry.loadTables(home.options);
  assert.equal(stored.options.checks[0].when, `=${field("ends")} != "" && ${field("ends")} < ${field("starts")}`);
  await home.apps.registry.renameField(actor, field("ends"), { key: "leaves" }, home.options);
  const [renamed] = await home.apps.registry.loadTables(home.options);
  assert.deepEqual(tableChecksByNames(renamed), [{ when: "=leaves != \"\" && leaves < starts", message: ENDS_FIRST.message }]);
  assert.deepEqual(await refusal(gate.create(ctx, "bookings", { guest: "Ada", starts: "2027-03-10", leaves: "2027-03-08" })), BEFORE_START);
});

test("changing a table's checks replaces them, and an empty list takes them away", async (context) => {
  const { home, actor, ctx, gate } = await homeWith(context);
  const { registry } = home.apps;
  const named = { when: "=guest == \"\"", message: "Every booking names its guest." };
  assert.deepEqual((await registry.changeTableChecks(actor, "bookings", [named], home.options)).checks, [named]);
  // The end before the start is no longer refused; a booking without a guest is.
  const ada = await gate.create(ctx, "bookings", { guest: "Ada", starts: "2027-03-10", ends: "2027-03-08" });
  assert.equal(await gate.count(ctx, "bookings"), 1, `saved as ${ada.id}`);
  assert.deepEqual(await refusal(gate.create(ctx, "bookings", { starts: "2027-03-10" })),
    { status: 422, code: "apps_table_check_failed", message: "Every booking names its guest." });
  assert.deepEqual((await registry.changeTableChecks(actor, "bookings", [], home.options)).checks, []);
  await gate.create(ctx, "bookings", { starts: "2027-03-10" });
  assert.equal(await gate.count(ctx, "bookings"), 2);
});

test("checks that aren't a yes-or-no formula of the record, name a field it lacks, or are too many are refused when made", async (context) => {
  const home = await appsHome(context, { shared, slug: "apps-table-checks" });
  const actor = { type: "person", id: home.userId, name: "Pat" };
  const make = (checks) => refusal(home.apps.registry.createTable(actor, { ...BOOKINGS, checks }, home.options));
  const invalid = (message) => ({ status: 400, code: "apps_table_checks_invalid", message });
  assert.deepEqual(await make([{ when: "ends < starts", message: "No." }]),
    invalid("bookings's check 1: its when is a formula starting with \"=\", true for a record the table refuses, e.g. \"=ends < starts\"."));
  assert.deepEqual(await make([{ when: "=leaves < starts", message: "No." }]), invalid("bookings's check 1: bookings has no field \"leaves\"."));
  assert.deepEqual(await make([{ when: "=guest", message: "No." }]), invalid("bookings's check 1: its when gives string, not yes or no."));
  assert.deepEqual(await make([{ when: "=ends < starts", message: " " }]), invalid("bookings's check 1: its message says what is wrong, in at most 200 characters."));
  assert.deepEqual(await make(Array.from({ length: 11 }, () => ENDS_FIRST)), invalid("bookings has 11 checks: a table holds at most 10."));
});

test("a check naming a field removed since refuses nothing, and saves go on", async (context) => {
  const { home, actor, ctx, gate, field } = await homeWith(context, { ...BOOKINGS, checks: [{ when: "=ends < starts", message: ENDS_FIRST.message }] });
  const ends = field("ends");
  await home.apps.apps.removeField(actor, ends, home.options);
  const [table] = await home.apps.registry.loadTables(home.options);
  assert.deepEqual(tableChecksByNames(table), [{ when: `=${ends} < starts`, message: ENDS_FIRST.message }]);
  const booking = await gate.create(ctx, "bookings", { guest: "Ada", starts: "2027-03-10" });
  assert.deepEqual([booking[field("guest")], booking[field("starts")], await gate.count(ctx, "bookings")], ["Ada", "2027-03-10", 1]);
});
