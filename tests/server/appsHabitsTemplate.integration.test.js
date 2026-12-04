import assert from "node:assert/strict";
import test from "node:test";
import { asMember, day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// The Habit tracker, remade on the ready-made pieces: an app made from the old template takes the new version and
// keeps every habit and day done exactly as they were; Today lists the active habits with how their week goes. Each
// habit and day done becomes its person's own (D-145, amended 2026-12-02): the habits read as the person's own, yet every
// member of the home saw them.
const BEFORE = await templateBefore("habitsTemplateBefore.json");

test("an app on the old habits takes the new template, keeps every record where it belongs, and each habit and day done becomes its person's own", async (context) => {
  const { cleanup, home, ctx, takeUpdate, records, query, shown } = await oldTemplateApp(context, { key: "habits", slug: "habits-update", before: BEFORE });
  const { gate } = home.apps;
  const walk = await gate.create(ctx, "habits", { name: "Walk", per_week: 5, active: true });
  await gate.create(ctx, "habits", { name: "Old habit", active: false });
  await gate.create(ctx, "habit_checks", { habit: walk.id, day: day(0) });
  const kim = await asMember(home, cleanup, "Kim");
  const reading = await gate.create(kim, "habits", { name: "Read", per_week: 7, active: true });
  await gate.create(kim, "habit_checks", { habit: reading.id, day: day(0), note: "Kim's chapter" });
  const before = await records(["habits", "habit_checks"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  const tables = await home.apps.registry.loadTables(home.options);
  const fieldId = (table, key) => tables.find((entry) => entry.key === table).fields.find((field) => field.key === key).id;
  const after = await records(["habits", "habit_checks"]);
  const kims = { habits: [String(reading.id)], habit_checks: before.habit_checks.filter((record) => record[fieldId("habit_checks", "note")] === "Kim's chapter").map((record) => record.id) };
  // Each tick's habit and day, filled by the update as one value (see the test below).
  const habitDay = fieldId("habit_checks", "habit_day");
  assert.deepEqual(after.habit_checks.map((record) => record[habitDay]), [`${walk.id}:${day(0)}`]);
  for (const table of ["habits", "habit_checks"]) {
    const whose = fieldId(table, "whose");
    assert.deepEqual(after[table].map(({ [whose]: _whose, [habitDay]: _habitDay, ...record }) => record), before[table].filter((record) => !kims[table].includes(String(record.id))), `${table}: every record exactly as it was, Kim's now hers alone`);
    assert.deepEqual(after[table].map((record) => record[whose]?.id), after[table].map(() => String(home.userId)), `${table}: Pat's own`);
    assert.deepEqual((await gate.read(kim, table)).records.map((record) => [String(record.id), record[whose]?.id]), kims[table].map((id) => [id, kim.actor.id]), `${table}: Kim's own`);
  }
  assert.deepEqual((await query("today", "habits_shown")).map((row) => [row.name, row.done_today, row.this_week]), [["Walk", true, 1]]);
  assert.deepEqual(await shown("habits", "habits_shown", "name"), ["Old habit", "Walk"]);
});

// Ticks keep their habit and day as one value no two of a person's ticks share (Habit and day), which the update fills
// for the ticks made before: each tick's own, except where a habit was already ticked twice on a day (before the Habit
// tracker refused it), whose ticks all stay, with it left empty. Nothing is removed.
test("an app on the old habits fills each tick's habit and day, leaving it empty on a day ticked twice, and removes nothing", async (context) => {
  const { cleanup, home, ctx, takeUpdate } = await oldTemplateApp(context, { key: "habits", slug: "habits-days", before: BEFORE });
  const { gate } = home.apps;
  const walk = await gate.create(ctx, "habits", { name: "Walk", per_week: 5, active: true });
  const twice = [await gate.create(ctx, "habit_checks", { habit: walk.id, day: day(0) }), await gate.create(ctx, "habit_checks", { habit: walk.id, day: day(0), note: "Again" })];
  const yesterday = await gate.create(ctx, "habit_checks", { habit: walk.id, day: day(-1) });
  const kim = await asMember(home, cleanup, "Kim");
  const reading = await gate.create(kim, "habits", { name: "Read", per_week: 7, active: true });
  const kims = await gate.create(kim, "habit_checks", { habit: reading.id, day: day(0) });

  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  const tables = await home.apps.registry.loadTables(home.options);
  const habitDay = tables.find((entry) => entry.key === "habit_checks").fields.find((field) => field.key === "habit_day").id;
  const days = async (who) => Object.fromEntries((await gate.read(who, "habit_checks")).records.map((record) => [record.id, record[habitDay]]));
  assert.deepEqual(await days(ctx), { [twice[0].id]: null, [twice[1].id]: null, [yesterday.id]: `${walk.id}:${day(-1)}` });
  assert.deepEqual(await days(kim), { [kims.id]: `${reading.id}:${day(0)}` });
  // From now on a habit is ticked once a day, with the Habit tracker's words.
  await assert.rejects(gate.create(ctx, "habit_checks", { habit: walk.id, day: day(-1) }), { code: "apps_rule_refused", message: "This habit is already ticked for that day: each habit is ticked once a day." });
});
