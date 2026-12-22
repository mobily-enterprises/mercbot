import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { appsHome, holdRegistryClock, startAppsOnce } from "../support/appsHome.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// A repeating table (D-334): its `repeat` names a date field, how often (a number field or a number), in what unit (a
// day, week, month or year, or a choice field saying which) and what makes a record done (a yes/no field, or a choice
// field's value). When a record becomes done, by any way in (a form, a script, a sheet of changes), the data gate makes
// the next one in the same transaction: its date moved on from the done one's, done as the record was before it was
// done, its other values copied but the dates its moves stamp, and linked to the done one by its Previous field. Undoing the done record puts that next one
// away, unless someone has changed it since it was made. A table without `repeat`, as every one stored before it, makes
// nothing. Each test makes its own home on the file's started features.

let shared;
before(async () => {
  shared = await startAppsOnce();
});
after(() => shared.stop());

const person = (home) => ({ type: "person", id: home.userId, name: "Pat" });

/** Chores done every so many weeks, the number in the record (its `every`). */
const CHORES = {
  key: "chores",
  fields: [
    { key: "title", type: "text" },
    { key: "due", type: "date" },
    { key: "every", type: "number" },
    { key: "done", type: "yesno" }
  ],
  repeat: { date: "due", every: "every", unit: "week", done: "done" }
};

/** A new home with `table`: the owner's ctx, the gate, and the table's fields by key. */
async function homeWith(context, table = CHORES) {
  const home = await appsHome(context, { shared, slug: "apps-repeat" });
  const made = await home.apps.registry.createTable(person(home), table, home.options);
  const field = (key) => made.fields.find((entry) => entry.key === key).id;
  return { home, table: made, field, ctx: home.ctx(person(home)), gate: home.apps.gate };
}

/** A record's values by field key, the link's id alone, for the fields `keys`. */
const valuesOf = (record, field, keys) =>
  Object.fromEntries(keys.map((key) => [key, record[field(key)]?.id ?? record[field(key)]]));

/** The table's live records, oldest first, as `keys`' values. */
async function liveRecords({ gate, ctx, field }, keys, tableKey = "chores") {
  const { records } = await gate.read(ctx, tableKey, { page: { size: 500 } });
  const oldestFirst = records.toSorted((a, b) => Number(a.id) - Number(b.id));
  return oldestFirst.map((record) => ({ id: record.id, ...valuesOf(record, field, keys) }));
}

test("a weekly chore marked done makes the next one a week later, its other values copied and linked to the done one", async (context) => {
  const parts = await homeWith(context);
  const { gate, ctx } = parts;
  const chore = await gate.create(ctx, "chores", { title: "Bins", due: "2027-01-04", every: 1, done: false });
  await gate.update(ctx, "chores", chore.id, { done: true });
  const [done, next] = await liveRecords(parts, ["title", "due", "every", "done", "previous"]);
  assert.deepEqual(done, { id: chore.id, title: "Bins", due: "2027-01-04", every: 1, done: true, previous: null });
  assert.deepEqual({ ...next, id: undefined }, { id: undefined, title: "Bins", due: "2027-01-11", every: 1, done: false, previous: chore.id });
});

test("every two weeks, from the record's own number, moves the date on fourteen days", async (context) => {
  const parts = await homeWith(context);
  const chore = await parts.gate.create(parts.ctx, "chores", { title: "Windows", due: "2027-01-04", every: 2, done: false });
  await parts.gate.update(parts.ctx, "chores", chore.id, { done: true });
  assert.deepEqual((await liveRecords(parts, ["due"])).map((record) => record.due), ["2027-01-04", "2027-01-18"]);
});

test("a monthly record on the 31st repeats on the last day of the next month", async (context) => {
  const parts = await homeWith(context, {
    key: "bills",
    fields: [{ key: "title", type: "text" }, { key: "due", type: "date" }, { key: "paid", type: "yesno" }],
    repeat: { date: "due", every: 1, unit: "month", done: "paid" }
  });
  const bill = await parts.gate.create(parts.ctx, "bills", { title: "Rent", due: "2027-01-31", paid: false });
  await parts.gate.update(parts.ctx, "bills", bill.id, { paid: true });
  assert.deepEqual((await liveRecords(parts, ["due"], "bills")).map((record) => record.due), ["2027-01-31", "2027-02-28"]);
});

test("a choice field's value makes it done, a choice field its unit, the next one starts at the value it was done from, and the dates its moves stamp aren't copied", async (context) => {
  const parts = await homeWith(context, {
    key: "tasks",
    fields: [
      { key: "title", type: "text" },
      { key: "due", type: "date" },
      { key: "status", type: "choice", choices: ["To do", "Done"], moves: { "To do": ["Done"], Done: ["To do"], stamp: { Done: "finished" } } },
      { key: "finished", type: "date" },
      { key: "how_often", type: "choice", choices: ["Daily", "Yearly"] }
    ],
    repeat: { date: "due", every: 1, unit: "how_often", done: "status=Done" }
  });
  const task = await parts.gate.create(parts.ctx, "tasks", { title: "Renew", due: "2027-03-01", status: "To do", how_often: "Yearly" });
  await parts.gate.update(parts.ctx, "tasks", task.id, { status: "Done" });
  const [, next] = await liveRecords(parts, ["due", "status", "finished", "how_often"], "tasks");
  assert.deepEqual({ ...next, id: undefined }, { id: undefined, due: "2028-03-01", status: "To do", finished: null, how_often: "Yearly" });
});

test("undoing a done record puts away the next one it made", async (context) => {
  const parts = await homeWith(context);
  const chore = await parts.gate.create(parts.ctx, "chores", { title: "Bins", due: "2027-01-04", every: 1, done: false });
  await parts.gate.update(parts.ctx, "chores", chore.id, { done: true });
  await parts.gate.update(parts.ctx, "chores", chore.id, { done: false });
  assert.deepEqual(await liveRecords(parts, ["due", "done"]), [{ id: chore.id, due: "2027-01-04", done: false }]);
});

test("undoing a done record keeps the next one when it has been changed since it was made", async (context) => {
  const parts = await homeWith(context);
  const chore = await parts.gate.create(parts.ctx, "chores", { title: "Bins", due: "2027-01-04", every: 1, done: false });
  await parts.gate.update(parts.ctx, "chores", chore.id, { done: true });
  const [, next] = await liveRecords(parts, ["due"]);
  await parts.gate.update(parts.ctx, "chores", next.id, { title: "Bins and recycling" });
  await parts.gate.update(parts.ctx, "chores", chore.id, { done: false });
  assert.deepEqual(await liveRecords(parts, ["title", "due"]), [
    { id: chore.id, title: "Bins", due: "2027-01-04" },
    { id: next.id, title: "Bins and recycling", due: "2027-01-11" }
  ]);
});

test("a record done again while its next one is still there makes no second one", async (context) => {
  const parts = await homeWith(context);
  const chore = await parts.gate.create(parts.ctx, "chores", { title: "Bins", due: "2027-01-04", every: 1, done: false });
  await parts.gate.update(parts.ctx, "chores", chore.id, { done: true });
  const [, next] = await liveRecords(parts, ["due"]);
  await parts.gate.update(parts.ctx, "chores", next.id, { title: "Bins and recycling" });
  await parts.gate.update(parts.ctx, "chores", chore.id, { done: false });
  await parts.gate.update(parts.ctx, "chores", chore.id, { done: true });
  assert.deepEqual((await liveRecords(parts, ["due"])).map((record) => record.id), [chore.id, next.id]);
});

test("a script's records.update marking a record done makes the next one in its run", async (context) => {
  const parts = await homeWith(context);
  const { home, gate, ctx } = parts;
  const actor = person(home);
  const { apps, scripts } = home.apps;
  await apps.createApp(actor, { name: "Chores" }, home.options);
  const code = `async function main(input) {
    if (!input.id) return "none";
    await records.update("chores", input.id, { done: true });
    return "done";
  }`;
  const tests = [{ name: "no chore", input: {}, expect: "none" }];
  assert.deepEqual((await scripts.save(actor, "chores", { key: "finish", kind: "action", summary: "Marks a chore done", code, tests }, home.options)).errors, []);
  await apps.publish(actor, "chores", {}, home.options);
  const chore = await gate.create(ctx, "chores", { title: "Bins", due: "2027-01-04", every: 1, done: false });
  const appId = (await apps.find("chores", home.options)).id;
  assert.equal(await scripts.runNamed("action", appId, "finish", { id: chore.id }, { kind: "button" }, null, home.options), "done");
  assert.deepEqual((await liveRecords(parts, ["due", "done"])).map(({ due, done }) => [due, done]), [["2027-01-04", true], ["2027-01-11", false]]);
});

test("a sheet of changes marking records done makes each its next one, and one undoing them puts those away", async (context) => {
  const parts = await homeWith(context);
  const { gate, ctx, field } = parts;
  const made = await gate.createMany(ctx, "chores", [
    { title: "Bins", due: "2027-01-04", every: 1, done: false },
    { title: "Plants", due: "2027-01-05", every: 2, done: false }
  ]);
  const sheet = (word) => made.map((record) => ({ id: record.id, values: { [field("done")]: word } }));
  assert.deepEqual(await gate.changeRecords(ctx, "chores", sheet("yes")), { changed: 2, obsolete: 0, errors: [] });
  assert.deepEqual((await liveRecords(parts, ["title", "due", "done"])).map(({ title, due, done }) => [title, due, done]), [
    ["Bins", "2027-01-04", true], ["Plants", "2027-01-05", true], ["Bins", "2027-01-11", false], ["Plants", "2027-01-19", false]
  ]);
  await gate.changeRecords(ctx, "chores", sheet("no"));
  assert.deepEqual((await liveRecords(parts, ["due"])).map((record) => record.due), ["2027-01-04", "2027-01-05"]);
});

test("a table stored without repeat makes nothing when a record's yes/no field is ticked", async (context) => {
  const { repeat: _repeat, ...older } = CHORES;
  const parts = await homeWith(context, older);
  assert.equal(parts.table.fields.some((entry) => entry.key === "previous"), false, "no Previous field, as tables were made before");
  const chore = await parts.gate.create(parts.ctx, "chores", { title: "Bins", due: "2027-01-04", every: 1, done: false });
  await parts.gate.update(parts.ctx, "chores", chore.id, { done: true });
  assert.deepEqual((await liveRecords(parts, ["due"])).map((record) => record.due), ["2027-01-04"]);
});

test("a repeat naming a field that isn't a date is refused when the table is made", async (context) => {
  const home = await appsHome(context, { shared, slug: "apps-repeat" });
  await assert.rejects(
    home.apps.registry.createTable(person(home), { ...CHORES, repeat: { ...CHORES.repeat, date: "title" } }, home.options),
    { status: 400, code: "apps_table_repeat_invalid", message: "chores's repeat: its date must be a date field of the table, and title isn't." }
  );
});

test("marking many records done at once makes their next ones in the same statements for 3 as for 100", async (context) => {
  holdRegistryClock(context);
  const parts = await homeWith(context);
  const { home, gate, ctx, field } = parts;
  const chores = (count) => Array.from({ length: count }, (_, index) => ({ title: `Chore ${index + 1}`, due: "2027-01-04", every: 1, done: false }));
  // The home's record store is built by a first write, which isn't counted below.
  await gate.create(ctx, "chores", { title: "First", due: "2027-01-04", every: 1, done: false });
  const few = await gate.createMany(ctx, "chores", chores(3));
  const many = await gate.createMany(ctx, "chores", chores(100));
  const done = (records) => records.map((record) => ({ id: record.id, values: { [field("done")]: "yes" } }));
  const statements = [
    await queriesDuring(home.knex, () => gate.changeRecords(ctx, "chores", done(few))),
    await queriesDuring(home.knex, () => gate.changeRecords(ctx, "chores", done(many)))
  ];
  assert.equal(statements[0], statements[1], `statements for 3 chores done and for 100: ${statements}`);
  assert.equal(await gate.count(ctx, "chores"), 1 + 103 + 103);
});
