import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { uniqueTogetherByNames } from "../../packages/apps/src/shared/uniqueTogether.js";
import { appsHome, holdRegistryClock, startAppsOnce } from "../support/appsHome.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// Fields unique together (D-334): a table's `unique` lists, each two or more of its fields no two live records may hold
// the same values in at once (one tick a habit a day), kept by the data gate on every save, whoever makes it, under a
// lock on the values in the write's own transaction, so two saves at once can't both get in. A table stored without
// them saves as it always did. Each test makes its own home on the file's started features.

let shared;
before(async () => {
  shared = await startAppsOnce();
});
after(() => shared.stop());

const HABITS = { key: "habits", fields: [{ key: "name", type: "text" }] };
/** Ticks, one a habit a day. */
const TICKS = {
  key: "ticks",
  fields: [{ key: "habit", type: "link", target: "habits" }, { key: "day", type: "date" }, { key: "note", type: "text" }],
  unique: [["habit", "day"]]
};
const TAKEN = {
  status: 409,
  code: "apps_unique_together_taken",
  message: "Habit and Day: another record already has these together, and each record's must be different."
};

/** A refusal as a person meets it: its status, code and the words they read. */
const refusal = async (work) => {
  const error = await work.then(() => null, (caught) => caught);
  assert.ok(error, "refused");
  return { status: error.status, code: error.code, message: error.message };
};

/** A new home with Habits (Run and Read) and `ticks`: its member's ctx, the gate, the registry and the habits' ids. */
async function homeWith(context, ticks = TICKS) {
  const home = await appsHome(context, { shared, slug: "apps-unique-together" });
  const actor = { type: "person", id: home.userId, name: "Pat" };
  const { registry, gate } = home.apps;
  await registry.createTable(actor, HABITS, home.options);
  const made = await registry.createTable(actor, ticks, home.options);
  const ctx = home.ctx(actor);
  const run = (await gate.create(ctx, "habits", { name: "Run" })).id;
  const read = (await gate.create(ctx, "habits", { name: "Read" })).id;
  const field = (key) => made.fields.find((entry) => entry.key === key).id;
  return { home, actor, made, ctx, gate, registry, field, run, read };
}

test("a second tick of a habit on the same day is refused in the table's own words", async (context) => {
  const { ctx, gate, run } = await homeWith(context);
  await gate.create(ctx, "ticks", { habit: run, day: "2027-03-10" });
  assert.deepEqual(await refusal(gate.create(ctx, "ticks", { habit: run, day: "2027-03-10", note: "again" })), TAKEN);
  assert.equal(await gate.count(ctx, "ticks"), 1);
});

test("a tick of another habit that day, or of the habit another day, saves", async (context) => {
  const { ctx, gate, run, read } = await homeWith(context);
  await gate.create(ctx, "ticks", { habit: run, day: "2027-03-10" });
  await gate.create(ctx, "ticks", { habit: read, day: "2027-03-10" });
  await gate.create(ctx, "ticks", { habit: run, day: "2027-03-11" });
  assert.equal(await gate.count(ctx, "ticks"), 3);
});

test("two ticks of a habit on one day saved at once: one gets in and the other is refused", async (context) => {
  const { ctx, gate, run } = await homeWith(context);
  const outcomes = await Promise.allSettled([
    gate.create(ctx, "ticks", { habit: run, day: "2027-03-10", note: "first" }),
    gate.create(ctx, "ticks", { habit: run, day: "2027-03-10", note: "second" })
  ]);
  assert.deepEqual(outcomes.map((outcome) => outcome.status).sort(), ["fulfilled", "rejected"]);
  const lost = outcomes.find((outcome) => outcome.status === "rejected").reason;
  assert.deepEqual({ status: lost.status, code: lost.code, message: lost.message }, TAKEN);
  assert.equal(await gate.count(ctx, "ticks"), 1);
});

test("a change that moves a tick onto a day its habit already has is refused, and the tick stays as it was", async (context) => {
  const { ctx, gate, run, field } = await homeWith(context);
  await gate.create(ctx, "ticks", { habit: run, day: "2027-03-10" });
  const later = await gate.create(ctx, "ticks", { habit: run, day: "2027-03-11" });
  assert.deepEqual(await refusal(gate.update(ctx, "ticks", later.id, { day: "2027-03-10" })), TAKEN);
  assert.equal((await gate.get(ctx, "ticks", later.id))[field("day")], "2027-03-11");
});

test("two ticks of a habit on one day made in one call are refused, and nothing is made", async (context) => {
  const { ctx, gate, run } = await homeWith(context);
  const both = [{ habit: run, day: "2027-03-10" }, { habit: run, day: "2027-03-10" }];
  assert.deepEqual(await refusal(gate.createMany(ctx, "ticks", both)), TAKEN);
  assert.equal(await gate.count(ctx, "ticks"), 0);
});

test("a many-record change that moves a tick onto a day its habit already has is refused, and the tick keeps its day", async (context) => {
  const { ctx, gate, run, field } = await homeWith(context);
  await gate.create(ctx, "ticks", { habit: run, day: "2027-03-10" });
  const later = await gate.create(ctx, "ticks", { habit: run, day: "2027-03-11" });
  assert.deepEqual(await refusal(gate.updateMany(ctx, "ticks", [{ id: later.id, values: { day: "2027-03-10" } }])), TAKEN);
  assert.equal((await gate.get(ctx, "ticks", later.id))[field("day")], "2027-03-11");
});

test("a put-away tick's day is free for another tick, and refused when the put-away one comes back", async (context) => {
  const { ctx, gate, run } = await homeWith(context);
  const first = await gate.create(ctx, "ticks", { habit: run, day: "2027-03-10" });
  await gate.markObsolete(ctx, "ticks", first.id);
  await gate.create(ctx, "ticks", { habit: run, day: "2027-03-10" });
  assert.deepEqual(await refusal(gate.restore(ctx, "ticks", first.id)), TAKEN);
});

test("ticks with an empty day never count: a habit has any number of them", async (context) => {
  const { ctx, gate, run } = await homeWith(context);
  await gate.create(ctx, "ticks", { habit: run, note: "one" });
  await gate.create(ctx, "ticks", { habit: run, note: "two" });
  assert.equal(await gate.count(ctx, "ticks"), 2);
});

test("text unique together compares without case", async (context) => {
  const { ctx, gate } = await homeWith(context, {
    key: "ticks",
    fields: [{ key: "who", type: "text" }, { key: "day", type: "date" }],
    unique: [["who", "day"]]
  });
  await gate.create(ctx, "ticks", { who: "Ann", day: "2027-03-10" });
  const taken = { ...TAKEN, message: "Who and Day: another record already has these together, and each record's must be different." };
  assert.deepEqual(await refusal(gate.create(ctx, "ticks", { who: "ANN", day: "2027-03-10" })), taken);
});

test("an import's row repeating another row's habit and day is reported by its sheet row, and nothing goes in", async (context) => {
  const { ctx, gate, field } = await homeWith(context);
  const row = (day) => ({ [field("habit")]: "Run", [field("day")]: day });
  const answer = await gate.importRecords(ctx, "ticks", [row("2027-03-10"), row("2027-03-11"), row("2027-03-10")]);
  assert.deepEqual(answer, { imported: 0, errors: [{ row: 4, message: TAKEN.message }] });
  assert.equal(await gate.count(ctx, "ticks"), 0);
});

test("an import's row whose habit and day a live tick holds is reported by its sheet row", async (context) => {
  const { ctx, gate, field, run } = await homeWith(context);
  await gate.create(ctx, "ticks", { habit: run, day: "2027-03-11" });
  const row = (day) => ({ [field("habit")]: "Run", [field("day")]: day });
  assert.deepEqual(await gate.importRecords(ctx, "ticks", [row("2027-03-10"), row("2027-03-11")]), { imported: 0, errors: [{ row: 3, message: TAKEN.message }] });
});

test("checking an import's ticks costs the same statements for a few rows as for hundreds", async (context) => {
  holdRegistryClock(context);
  const { home, ctx, gate, field } = await homeWith(context);
  const rows = (count, month) => Array.from({ length: count }, (_, index) => ({
    [field("habit")]: "Run", [field("day")]: new Date(Date.UTC(2027, month, 1) + index * 86_400_000).toISOString().slice(0, 10)
  }));
  const few = await queriesDuring(home.knex, () => gate.importRecords(ctx, "ticks", rows(3, 0), { dryRun: true }));
  const many = await queriesDuring(home.knex, () => gate.importRecords(ctx, "ticks", rows(200, 0), { dryRun: true }));
  assert.equal(many, few);
  const writeFew = await queriesDuring(home.knex, () => gate.importRecords(ctx, "ticks", rows(3, 0)));
  const writeMany = await queriesDuring(home.knex, () => gate.importRecords(ctx, "ticks", rows(200, 1)));
  assert.equal(writeMany, writeFew);
});

test("fields made unique together while two live records share their values are refused naming them, and kept once they differ", async (context) => {
  const { home, actor, ctx, gate, registry, run } = await homeWith(context, { ...TICKS, unique: undefined });
  const first = await gate.create(ctx, "ticks", { habit: run, day: "2027-03-10" });
  await gate.create(ctx, "ticks", { habit: run, day: "2027-03-10" });
  assert.deepEqual(await refusal(registry.changeUniqueTogether(actor, "ticks", [["habit", "day"]], home.options)), {
    status: 409,
    code: "apps_unique_together_shared",
    message: "Habit and Day can't be unique together yet: 2 records share their values. Change them first."
  });
  await gate.update(ctx, "ticks", first.id, { day: "2027-03-09" });
  const changed = await registry.changeUniqueTogether(actor, "ticks", [["habit", "day"]], home.options);
  assert.deepEqual(changed.unique, [["habit", "day"]]);
  assert.deepEqual(await refusal(gate.create(ctx, "ticks", { habit: run, day: "2027-03-09" })), TAKEN);
});

test("on a personal table each person's values are their own: two people tick the same habit and day, a second tick is refused", async (context) => {
  const home = await appsHome(context, { shared, slug: "apps-unique-together-personal" });
  const ben = String((await home.knex("users").orderBy("id").offset(1).first()).id);
  await home.knex("workspace_memberships").insert([
    { workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" },
    { workspace_id: home.workspaceId, user_id: ben, role_sid: "member", status: "active" }
  ]);
  const ann = home.ctx({ type: "person", id: home.userId, name: "Ann" });
  const benCtx = { options: home.memberOptions(ben, home.workspace), actor: { type: "person", id: ben, name: "Ben" }, via: { kind: "data" } };
  const { registry, gate } = home.apps;
  await registry.createTable(ann.actor, {
    key: "ticks",
    personal: true,
    fields: [{ key: "habit", type: "text" }, { key: "day", type: "date" }],
    unique: [["habit", "day"]]
  }, home.options);
  await gate.create(ann, "ticks", { habit: "Run", day: "2027-03-10" });
  await gate.create(benCtx, "ticks", { habit: "Run", day: "2027-03-10" });
  assert.deepEqual([await gate.count(ann, "ticks"), await gate.count(benCtx, "ticks")], [1, 1]);
  assert.deepEqual(await refusal(gate.create(benCtx, "ticks", { habit: "Run", day: "2027-03-10" })), TAKEN);
  assert.deepEqual([await gate.count(ann, "ticks"), await gate.count(benCtx, "ticks")], [1, 1]);
});

test("unique together naming a field the table lacks, or a single field, is refused in words", async (context) => {
  const { home, actor, registry } = await homeWith(context, { ...TICKS, unique: undefined });
  const invalid = (message) => ({ status: 400, code: "apps_unique_together_invalid", message });
  assert.deepEqual(await refusal(registry.changeUniqueTogether(actor, "ticks", [["habit", "week"]], home.options)),
    invalid("ticks's unique together: it has no field \"week\"."));
  assert.deepEqual(await refusal(registry.changeUniqueTogether(actor, "ticks", [["habit"]], home.options)),
    invalid("ticks's unique together: each list names 2 to 4 different fields; one field alone is made unique on its own."));
});

test("a table stored without unique lists, as every one before them, takes the same values twice", async (context) => {
  const { home, ctx, gate, run, made } = await homeWith(context, { ...TICKS, unique: undefined });
  await home.knex("app_tables").where({ id: made.id }).update({ options: null }); // stored before table options
  await home.apps.registry.changed(home.options);
  await gate.create(ctx, "ticks", { habit: run, day: "2027-03-10" });
  await gate.create(ctx, "ticks", { habit: run, day: "2027-03-10" });
  assert.equal(await gate.count(ctx, "ticks"), 2);
  assert.equal(uniqueTogetherByNames((await home.apps.registry.loadTables(home.options)).find((table) => table.key === "ticks")), null);
});
