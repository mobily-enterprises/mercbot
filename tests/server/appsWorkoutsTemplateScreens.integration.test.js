import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";

// Workouts' This week pane, its Weeks charts and a workout's pace, read as their person reads them on a fresh install, on
// Wednesday 17 June 2026: the week started on Monday 15 June, and the twelve weeks shown start on Monday 30 March, so
// Tuesday 24 and Wednesday 25 March, of a week only part shown, are left out. Each screen only reads, so they read one
// install.

/** Workouts on a fresh install on that Wednesday, with `rows` logged: each `[on, kind, minutes, km or null]`. */
async function logged(context, slug, rows) {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-06-17T12:00:00.000Z") });
  const app = await freshTemplateApp(context, "workouts", slug);
  const made = [];
  for (const [on, kind, minutes, km] of rows) {
    made.push(await app.gate.create(app.ctx, "workouts", { on, kind, minutes, ...(km === null ? {} : { distance_km: km }) }));
  }
  return { ...app, made };
}

const WEEKS = [
  ["2026-06-17", "Run", 30, 5],
  ["2026-06-16", "Swim", 40, null],
  ["2026-06-15", "Run", 25, 4],
  ["2026-06-14", "Cycle", 60, 20],
  ["2026-03-30", "Walk", 45, 6],
  ["2026-03-25", "Walk", 50, 3],
  ["2026-03-24", "Run", 90, 15]
];

test("Workouts on that Wednesday", async (context) => {
  const { made, query } = await logged(context, "workouts-screens", WEEKS);

  await context.test("This week adds up the minutes of each kind since Monday, with the week's total", async () => {
    const { totals, grandTotal } = await query("log", "thisWeek");
    assert.deepEqual(totals.map((row) => [row.key, row.count, row.total]), [["Run", 2, 55], ["Swim", 1, 40]]);
    assert.deepEqual([grandTotal.count, grandTotal.total], [3, 95]);
  });

  await context.test("Weeks adds up the minutes of each of the last twelve weeks", async () => {
    const { totals } = await query("weeks", "minutes");
    assert.deepEqual(totals.map((row) => [row.key, row.total]), [["2026-03-30", 45], ["2026-06-08", 60], ["2026-06-15", 95]]);
  });

  await context.test("Weeks adds up the kilometres of each of the last twelve weeks", async () => {
    const { totals } = await query("weeks", "km");
    assert.deepEqual(totals.map((row) => [row.key, row.total]), [["2026-03-30", 6], ["2026-06-08", 20], ["2026-06-15", 9]]);
  });

  await context.test("Weeks counts the sessions of each kind in the last twelve weeks", async () => {
    const { totals } = await query("weeks", "kinds");
    assert.deepEqual(totals.map((row) => [row.key, row.count]), [["Run", 2], ["Cycle", 1], ["Swim", 1], ["Walk", 1]]);
  });

  await context.test("A workout's pace is its minutes per kilometre, and 0 with no distance", async () => {
    const pace = async (record) => (await query("workout", "workouts_record", { id: String(record.id) })).record.pace;
    assert.deepEqual([await pace(made[0]), await pace(made[1])], [6, 0], "the Run's 30 minutes over 5 km, the Swim's none");
  });
});
