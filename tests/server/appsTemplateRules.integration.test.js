import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { appsHome, appsParts, startAppsOnce } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { asOwner } from "../support/templateTests.mjs";

// Rules a ready-made app keeps in its data (D-140): what the template says there's one of is refused through the data
// gate, however the record is written (a screen's form, the Data tab, a bot's record tools), with words the person can
// act on. Each app is installed from its template in a home of its own and published, so its rules run on every save:
// once for the file, on the apps features the file starts once, and each test makes its own records in it and reads only
// those, so no test sees another's.

/** A home with `key`'s app installed and published, its person (Pat) a member, and Pat's gate ctx. */
async function homeWithApp(owner, key) {
  const home = await appsHome(owner, { slug: `tpl-rules-${key}`.slice(0, 40), shared });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, key);
  assert.deepEqual(errors, []);
  await home.apps.publishDraft(ctx, app.slug, { canManage: true });
  return { home, gate: home.apps.gate, ctx };
}

// The apps features, started once for the file, and each app more than one test below uses, installed and published
// once in a home of its own; all go with the file. Each install is a hook of its own, so each is held to its own work
// (one app's install and publish, 0.6 to 1.8 s), not three together.
const fileCleanup = cleanupStack({ after });
let shared = null;
const homes = {};
before(async () => {
  shared = await startAppsOnce();
  fileCleanup.after(() => shared.stop());
});
for (const key of ["habits", "room_bookings", "plants"]) before(async () => { homes[key] = await homeWithApp(fileCleanup, key); });

const refusedWith = (message) => ({ status: 400, code: "apps_rule_refused", message });

/**
 * `table`'s records as the gate reads them, each as its `keys` fields' values (records come keyed by field id): those of
 * `records` (the test's own, by id) when given, in the gate's order.
 */
async function valuesOf(home, ctx, table, keys, records = null) {
  const fields = (await home.apps.registry.loadTables(home.options)).find((entry) => entry.key === table).fields;
  const ids = keys.map((key) => fields.find((field) => field.key === key).id);
  const own = records && new Set(records.map((record) => String(record.id)));
  return (await home.apps.gate.read(ctx, table)).records
    .filter((record) => !own || own.has(String(record.id)))
    .map((record) => ids.map((id) => record[id] ?? null));
}

test("the Habit tracker refuses a second tick of a habit on a day it's ticked, made or moved there", async () => {
  const { gate, ctx } = homes.habits;
  const walk = await gate.create(ctx, "habits", { name: "Walk", active: true });
  await gate.create(ctx, "habit_checks", { habit: walk.id, day: "2026-06-08" });
  await assert.rejects(gate.create(ctx, "habit_checks", { habit: walk.id, day: "2026-06-08", note: "Again" }), refusedWith("This habit is already ticked for that day: each habit is ticked once a day."));
  const tuesday = await gate.create(ctx, "habit_checks", { habit: walk.id, day: "2026-06-09" });
  await assert.rejects(gate.update(ctx, "habit_checks", tuesday.id, { day: "2026-06-08" }), refusedWith("This habit is already ticked for that day: each habit is ticked once a day."));
});

test("the Habit tracker ticks another habit the same day, and a tick's note changes", async () => {
  const { home, gate, ctx } = homes.habits;
  const walk = await gate.create(ctx, "habits", { name: "Walk", active: true });
  const read = await gate.create(ctx, "habits", { name: "Read", active: true });
  const tick = await gate.create(ctx, "habit_checks", { habit: walk.id, day: "2026-06-08" });
  const other = await gate.create(ctx, "habit_checks", { habit: read.id, day: "2026-06-08" });
  await gate.update(ctx, "habit_checks", tick.id, { note: "Round the park" });
  const checks = await valuesOf(home, ctx, "habit_checks", ["habit", "day", "note"], [tick, other]);
  const byName = { [walk.id]: "Walk", [read.id]: "Read" };
  assert.deepEqual(checks.map(([habit, ...rest]) => [byName[habit.id], ...rest]).sort(), [["Read", "2026-06-08", null], ["Walk", "2026-06-08", "Round the park"]]);
});

// Two ticks of one habit at the same moment (a double tap, two devices) both pass the rule's read, made before either is
// saved: here they're held together once both have, as they'd be at the same moment. The table holds a tick's Habit and
// Day unique together (D-334), so the gate, checking them under its lock, saves one and refuses the other.
test("the Habit tracker saves one of two ticks of a habit made at the same moment, and refuses the other", async () => {
  const { home, gate, ctx } = homes.habits;
  const walk = await gate.create(ctx, "habits", { name: "Walk", active: true });
  const waiting = [];
  const together = appsParts(home, {
    beforeSave: async (...args) => {
      const values = await home.apps.scripts.beforeSave(...args);
      await new Promise((resolve) => {
        waiting.push(resolve);
        if (waiting.length === 2) waiting.splice(0).forEach((release) => release());
      });
      return values;
    }
  }).gate;
  const ticks = await Promise.allSettled([1, 2].map(() => together.create(ctx, "habit_checks", { habit: walk.id, day: "2026-06-08" })));
  assert.deepEqual(ticks.map((tick) => tick.status).sort(), ["fulfilled", "rejected"]);
  const refused = ticks.find((tick) => tick.status === "rejected").reason;
  assert.deepEqual([refused.status, refused.code, refused.message], [409, "apps_unique_together_taken", "Habit and Day: another record already has these together, and each record's must be different."]);
  // The ticks of this test's own habit: one.
  assert.equal((await valuesOf(home, ctx, "habit_checks", ["habit"])).filter(([habit]) => String(habit?.id) === String(walk.id)).length, 1);
});

test("Room bookings refuses a booking of a room at a time it's already booked, made or moved there", async () => {
  const { gate, ctx } = homes.room_bookings;
  const atlas = await gate.create(ctx, "rooms", { name: "Atlas", seats: 8 });
  await gate.create(ctx, "room_bookings", { room: atlas.id, title: "Planning", starts: "2026-12-01T10:00:00.000Z", ends: "2026-12-01T11:00:00.000Z" });
  const refused = refusedWith("This room is already booked at that time, for Planning: pick another time or another room.");
  await assert.rejects(gate.create(ctx, "room_bookings", { room: atlas.id, title: "Interview", starts: "2026-12-01T10:30:00.000Z", ends: "2026-12-01T11:30:00.000Z" }), refused);
  await assert.rejects(gate.create(ctx, "room_bookings", { room: atlas.id, title: "Interview", starts: "2026-12-01T09:00:00.000Z", ends: "2026-12-01T12:00:00.000Z" }), refused);
  const after = await gate.create(ctx, "room_bookings", { room: atlas.id, title: "Interview", starts: "2026-12-01T11:00:00.000Z", ends: "2026-12-01T12:00:00.000Z" });
  await assert.rejects(gate.update(ctx, "room_bookings", after.id, { starts: "2026-12-01T10:45:00.000Z" }), refused);
});

// The table holds a room booked once at a time and each booking ending after it starts (its checks and noOverlap,
// D-334), kept by the gate whatever the rules do: here on a gate with no rules, so the table alone refuses.
test("Room bookings' table refuses an overlapping booking and one ending before it starts, with no rule to do it", async () => {
  const { home, gate, ctx } = homes.room_bookings;
  const ruleless = appsParts(home).gate;
  const vega = await gate.create(ctx, "rooms", { name: "Vega", seats: 6 });
  await ruleless.create(ctx, "room_bookings", { room: vega.id, title: "Planning", starts: "2026-12-01T10:00:00.000Z", ends: "2026-12-01T11:00:00.000Z" });
  await assert.rejects(ruleless.create(ctx, "room_bookings", { room: vega.id, title: "Interview", starts: "2026-12-01T10:30:00.000Z", ends: "2026-12-01T11:30:00.000Z" }),
    { status: 409, code: "apps_overlap_taken", message: "Vega is already booked 10:00–11:00." });
  await assert.rejects(ruleless.create(ctx, "room_bookings", { room: vega.id, title: "Backwards", starts: "2026-12-01T15:00:00.000Z", ends: "2026-12-01T14:00:00.000Z" }),
    { status: 422, code: "apps_table_check_failed", message: "A booking ends after it starts: check its start and end times." });
  const vegas = (await valuesOf(home, ctx, "room_bookings", ["room", "title"])).filter(([room]) => String(room?.id) === String(vega.id));
  assert.deepEqual(vegas.map(([, title]) => title), ["Planning"], "nothing else saved");
});

test("Room bookings refuses a booking brought back at a time its room has been booked since, and brings back one that's free", async () => {
  const { gate, ctx } = homes.room_bookings;
  // A room of its own: a room's name is the home's one of it (Atlas is the test above's).
  const atlas = await gate.create(ctx, "rooms", { name: "Orion", seats: 8 });
  const planning = await gate.create(ctx, "room_bookings", { room: atlas.id, title: "Planning", starts: "2026-12-01T10:00:00.000Z", ends: "2026-12-01T11:00:00.000Z" });
  const review = await gate.create(ctx, "room_bookings", { room: atlas.id, title: "Review", starts: "2026-12-01T14:00:00.000Z", ends: "2026-12-01T15:00:00.000Z" });
  await gate.markObsolete(ctx, "room_bookings", planning.id);
  await gate.markObsolete(ctx, "room_bookings", review.id);
  await gate.create(ctx, "room_bookings", { room: atlas.id, title: "Interview", starts: "2026-12-01T10:30:00.000Z", ends: "2026-12-01T11:30:00.000Z" });
  await assert.rejects(gate.restore(ctx, "room_bookings", planning.id), refusedWith("This room is already booked at that time, for Interview: pick another time or another room."));
  assert.equal((await gate.get(ctx, "room_bookings", planning.id)).obsolete, true, "it stays put away");
  assert.equal((await gate.restore(ctx, "room_bookings", review.id)).obsolete, false, "the afternoon is free");
});

test("Leave requests refuses a request that ends before it starts, made or moved so", async (context) => {
  const { home, gate, ctx } = await homeWithApp(context, "leave");
  const refused = refusedWith("A request ends on its first day or after it: check its from and to dates.");
  await assert.rejects(gate.create(ctx, "leave_requests", { person: "Ana", from: "2026-06-12", to: "2026-06-10", status: "Pending" }), refused);
  const oneDay = await gate.create(ctx, "leave_requests", { person: "Ana", from: "2026-06-12", to: "2026-06-12", status: "Pending" });
  await assert.rejects(gate.update(ctx, "leave_requests", oneDay.id, { from: "2026-06-15" }), refused);
  await gate.update(ctx, "leave_requests", oneDay.id, { to: "2026-06-16", note: "Long weekend" });
  assert.deepEqual(await valuesOf(home, ctx, "leave_requests", ["from", "to"]), [["2026-06-12", "2026-06-16"]]);
});

test("Jobs and work orders refuses a job that finishes before it starts, made or moved so", async (context) => {
  const { home, gate, ctx } = await homeWithApp(context, "work_orders");
  const refused = refusedWith("A job finishes on the day it starts or after it: check its start and finish dates.");
  await assert.rejects(gate.create(ctx, "work_orders", { title: "Fence", starts: "2026-06-12", finishes: "2026-06-10" }), refused);
  const oneDay = await gate.create(ctx, "work_orders", { title: "Gutters", starts: "2026-06-12", finishes: "2026-06-12" });
  await assert.rejects(gate.update(ctx, "work_orders", oneDay.id, { starts: "2026-06-15" }), refused);
  await gate.update(ctx, "work_orders", oneDay.id, { finishes: "2026-06-16", notes: "Two days" });
  assert.deepEqual(await valuesOf(home, ctx, "work_orders", ["starts", "finishes"]), [["2026-06-12", "2026-06-16"]]);
});

// Plant care's next watering follows its last one, whoever writes the plant: added with when it was last watered, or
// with that or how often it's watered changed by hand. A save that sets the next watering itself (Watered, its Undo)
// keeps what it set, and a plant never watered needs water now.
test("Plant care sets a plant's next watering from its last one, added or changed by hand", async () => {
  const { home, gate, ctx } = homes.plants;
  const fern = await gate.create(ctx, "plants", { name: "Fern", water_every_days: 7, last_watered: "2026-06-06" });
  const next = async () => (await valuesOf(home, ctx, "plants", ["next_water"], [fern]))[0][0];
  assert.equal(await next(), "2026-06-13");
  await gate.update(ctx, "plants", fern.id, { water_every_days: 3 });
  assert.equal(await next(), "2026-06-09");
  await gate.update(ctx, "plants", fern.id, { last_watered: "2026-06-07" });
  assert.equal(await next(), "2026-06-10");
  await gate.update(ctx, "plants", fern.id, { notes: "By the window" });
  assert.equal(await next(), "2026-06-10");
});

test("Plant care keeps the next watering a save sets itself, and a plant never watered needs water now", async () => {
  const { home, gate, ctx } = homes.plants;
  const fern = await gate.create(ctx, "plants", { name: "Fern", water_every_days: 7, last_watered: "2026-06-01", next_water: "2026-06-05" });
  await gate.update(ctx, "plants", fern.id, { last_watered: "2026-06-08", next_water: "2026-06-20" });
  const basil = await gate.create(ctx, "plants", { name: "Basil", water_every_days: 2 });
  assert.deepEqual((await valuesOf(home, ctx, "plants", ["name", "next_water"], [fern, basil])).sort(), [["Basil", null], ["Fern", "2026-06-20"]]);
});
