import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";

// Rules a ready-made app keeps in its data (D-140): what the template says there's one of is refused through the data
// gate, however the record is written (a screen's form, the Data tab, a bot's record tools), with words the person can
// act on. Each app is installed from its template in a home of its own and published, so its rules run on every save.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

/** A home with `key`'s app installed and published, its person (Pat) a member, and Pat's gate ctx. */
async function homeWithApp(context, key) {
  const home = await appsHome(context, { slug: `tpl-rules-${key}`.slice(0, 40) });
  await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" }, { kind: "data" });
  const { app, errors } = await home.apps.installTemplate(ctx, key);
  assert.deepEqual(errors, []);
  await home.apps.publishDraft(ctx, app.slug, { canManage: true });
  return { home, gate: home.apps.gate, ctx };
}

const refusedWith = (message) => ({ status: 400, code: "apps_rule_refused", message });

test("the Habit tracker refuses a second tick of a habit on a day it's ticked, made or moved there", async (context) => {
  const { gate, ctx } = await homeWithApp(context, "habits");
  const walk = await gate.create(ctx, "habits", { name: "Walk", active: true });
  await gate.create(ctx, "habit_checks", { habit: walk.id, day: "2026-06-08" });
  await assert.rejects(gate.create(ctx, "habit_checks", { habit: walk.id, day: "2026-06-08", note: "Again" }), refusedWith("This habit is already ticked for 2026-06-08: each habit is ticked once a day."));
  const tuesday = await gate.create(ctx, "habit_checks", { habit: walk.id, day: "2026-06-09" });
  await assert.rejects(gate.update(ctx, "habit_checks", tuesday.id, { day: "2026-06-08" }), refusedWith("This habit is already ticked for 2026-06-08: each habit is ticked once a day."));
});

test("the Habit tracker ticks another habit the same day, and a tick's note changes", async (context) => {
  const { gate, ctx } = await homeWithApp(context, "habits");
  const walk = await gate.create(ctx, "habits", { name: "Walk", active: true });
  const read = await gate.create(ctx, "habits", { name: "Read", active: true });
  const tick = await gate.create(ctx, "habit_checks", { habit: walk.id, day: "2026-06-08" });
  await gate.create(ctx, "habit_checks", { habit: read.id, day: "2026-06-08" });
  await gate.update(ctx, "habit_checks", tick.id, { note: "Round the park" });
  const checks = (await gate.read(ctx, "habit_checks")).records;
  assert.equal(checks.length, 2);
});

// Two ticks of one habit at the same moment (a double tap, two devices) both pass the rule's read, made before either is
// saved: here they're held together once both have, as they'd be at the same moment. The rule fills the tick's habit and
// day as one value (Habit and day) no two ticks share, so the gate, checking it under its lock, saves one and refuses the
// other.
test("the Habit tracker saves one of two ticks of a habit made at the same moment, and refuses the other", async (context) => {
  const { home, gate, ctx } = await homeWithApp(context, "habits");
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
  assert.deepEqual([refused.status, refused.code, refused.message], [409, "apps_value_unique_taken", "Habit and day: another record already has that, and each record's must be different."]);
  assert.equal((await gate.read(ctx, "habit_checks")).records.length, 1);
});

test("Room bookings refuses a booking of a room at a time it's already booked, made or moved there", async (context) => {
  const { gate, ctx } = await homeWithApp(context, "room_bookings");
  const atlas = await gate.create(ctx, "rooms", { name: "Atlas", seats: 8 });
  await gate.create(ctx, "room_bookings", { room: atlas.id, title: "Planning", starts: "2026-12-01T10:00:00.000Z", ends: "2026-12-01T11:00:00.000Z" });
  const refused = refusedWith("This room is already booked at that time, for Planning: pick another time or another room.");
  await assert.rejects(gate.create(ctx, "room_bookings", { room: atlas.id, title: "Interview", starts: "2026-12-01T10:30:00.000Z", ends: "2026-12-01T11:30:00.000Z" }), refused);
  await assert.rejects(gate.create(ctx, "room_bookings", { room: atlas.id, title: "Interview", starts: "2026-12-01T09:00:00.000Z", ends: "2026-12-01T12:00:00.000Z" }), refused);
  const after = await gate.create(ctx, "room_bookings", { room: atlas.id, title: "Interview", starts: "2026-12-01T11:00:00.000Z", ends: "2026-12-01T12:00:00.000Z" });
  await assert.rejects(gate.update(ctx, "room_bookings", after.id, { starts: "2026-12-01T10:45:00.000Z" }), refused);
});

test("Room bookings books another room at the same time, and a booking changes its own details", async (context) => {
  const { gate, ctx } = await homeWithApp(context, "room_bookings");
  const atlas = await gate.create(ctx, "rooms", { name: "Atlas", seats: 8 });
  const nook = await gate.create(ctx, "rooms", { name: "Nook", seats: 3 });
  const planning = await gate.create(ctx, "room_bookings", { room: atlas.id, title: "Planning", starts: "2026-12-01T10:00:00.000Z", ends: "2026-12-01T11:00:00.000Z" });
  await gate.create(ctx, "room_bookings", { room: nook.id, title: "Interview", starts: "2026-12-01T10:00:00.000Z", ends: "2026-12-01T11:00:00.000Z" });
  await gate.update(ctx, "room_bookings", planning.id, { title: "Quarterly planning", ends: "2026-12-01T11:30:00.000Z" });
  assert.equal((await gate.read(ctx, "room_bookings")).records.length, 2);
});

test("Room bookings refuses a booking that ends before it starts", async (context) => {
  const { gate, ctx } = await homeWithApp(context, "room_bookings");
  const atlas = await gate.create(ctx, "rooms", { name: "Atlas", seats: 8 });
  const refused = refusedWith("A booking ends after it starts: check its start and end times.");
  await assert.rejects(gate.create(ctx, "room_bookings", { room: atlas.id, title: "Planning", starts: "2026-12-01T11:00:00.000Z", ends: "2026-12-01T10:00:00.000Z" }), refused);
  const planning = await gate.create(ctx, "room_bookings", { room: atlas.id, title: "Planning", starts: "2026-12-01T10:00:00.000Z", ends: "2026-12-01T11:00:00.000Z" });
  await assert.rejects(gate.update(ctx, "room_bookings", planning.id, { ends: "2026-12-01T09:30:00.000Z" }), refused);
});
