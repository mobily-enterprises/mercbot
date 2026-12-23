import assert from "node:assert/strict";
import test from "node:test";
import { asMember, day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Workouts, remade on the ready-made pieces: an app made from the old template takes the new version and keeps every
// workout exactly as it was, newest first, and on the calendar. Each workout becomes its logger's own (the review's Q20):
// workouts read as each person's own, yet every member of the home saw them.
const BEFORE = await templateBefore("workoutsTemplateBefore.json");

test("an app on the old workouts takes the new template, keeps every record where it belongs, and each workout becomes its logger's own", async (context) => {
  const { cleanup, home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "workouts", slug: "workouts-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "workouts", { on: day(-3), kind: "Run", minutes: 30, distance_km: 5 });
  await gate.create(ctx, "workouts", { on: day(-1), kind: "Swim", minutes: 40 });
  const kim = await asMember(home, cleanup, "Kim");
  await gate.create(kim, "workouts", { on: day(-2), kind: "Yoga", minutes: 20 });
  const before = await records(["workouts"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  const tables = await home.apps.registry.loadTables(home.options);
  const fieldId = (key) => tables.find((table) => table.key === "workouts").fields.find((field) => field.key === key).id;
  const whose = fieldId("whose");
  const kimsId = before.workouts.find((record) => record[fieldId("kind")] === "Yoga").id;
  const after = await records(["workouts"]);
  assert.deepEqual(after.workouts.map(({ [whose]: _whose, ...record }) => record), before.workouts.filter((record) => record.id !== kimsId), "every record exactly as it was, Kim's now hers alone");
  assert.deepEqual(after.workouts.map((record) => record[whose]?.id), after.workouts.map(() => String(home.userId)), "Pat's own");
  assert.deepEqual((await gate.read(kim, "workouts")).records.map((record) => [record.id, record[whose]?.id]), [[kimsId, kim.actor.id]], "Kim's own");
  assert.deepEqual(await shown("log", "workouts_shown", "kind"), ["Swim", "Run"]);
  assert.deepEqual(await shown("calendar", "workouts_shown", "kind"), ["Run", "Swim"], "Pat's own on the calendar, by their day");
});
