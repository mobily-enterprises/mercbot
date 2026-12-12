import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";

// The Habit tracker's Weeks and a habit's Each week, read as their person reads them on a fresh install, on Wednesday 17
// June 2026 (a week starts on Monday, 15 June).

/** Walk, ticked on Sunday 14, Monday 15 and Wednesday 17 June and on 1 June; Read, ticked on Tuesday 16 June. */
async function ticked(context, slug) {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-06-17T12:00:00.000Z") });
  const app = await freshTemplateApp(context, "habits", slug);
  const { gate, ctx } = app;
  const walk = await gate.create(ctx, "habits", { name: "Walk", per_week: 5, active: true });
  const read = await gate.create(ctx, "habits", { name: "Read", per_week: 7, active: true });
  for (const day of ["2026-06-01", "2026-06-14", "2026-06-15", "2026-06-17"]) await gate.create(ctx, "habit_checks", { habit: walk.id, day });
  await gate.create(ctx, "habit_checks", { habit: read.id, day: "2026-06-16" });
  return { ...app, walk };
}

test("Weeks counts each habit's days done this week, from Monday", async (context) => {
  const { query } = await ticked(context, "habits-this-week");
  const { totals } = await query("week", "thisWeek");
  assert.deepEqual(totals.map((row) => [row.label, row.count]), [["Walk", 2], ["Read", 1]]);
});

test("Weeks counts the days done in each week of the last twelve", async (context) => {
  const { query } = await ticked(context, "habits-by-week");
  const { totals } = await query("week", "byWeek");
  assert.deepEqual(totals.map((row) => [row.key, row.count]), [["2026-06-01", 1], ["2026-06-08", 1], ["2026-06-15", 3]]);
});

test("A habit's Each week counts its own days done in each week", async (context) => {
  const { query, walk } = await ticked(context, "habits-each-week");
  const { totals } = await query("habit", "byWeek", { id: String(walk.id) });
  assert.deepEqual(totals.map((row) => [row.key, row.count]), [["2026-06-01", 1], ["2026-06-08", 1], ["2026-06-15", 2]]);
});
