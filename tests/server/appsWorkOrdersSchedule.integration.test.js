import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";

// Jobs and work orders' Schedule, read as its person reads it on a fresh install on 17 June 2026: the jobs on the
// timeline, each in its crew's lane, from those that finished two weeks ago on.

test("Schedule shows the jobs that finish two weeks ago or later, and leaves out older ones", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-06-17T12:00:00.000Z") });
  const { gate, ctx, query } = await freshTemplateApp(context, "work_orders", "work-orders-schedule");
  for (const [title, starts, finishes, crew] of [
    ["Gutters", "2026-06-20", "2026-06-22", "Crew B"],
    ["Fence", "2026-06-05", "2026-06-07", "Crew A"],
    ["Roof", "2026-06-01", "2026-06-03", "Crew A"],
    ["Shed", "2026-05-25", "2026-05-28", "Crew C"],
    ["Patio", "2026-05-01", "2026-06-02", "Crew C"]
  ]) {
    await gate.create(ctx, "work_orders", { title, starts, finishes, crew, status: "Booked" });
  }

  // 3 June is fourteen days back: Roof finished then and stays; Patio finished the day before.
  const { records } = await query("schedule", "work_orders_shown");
  assert.deepEqual(records.map((row) => [row.title, row.crew]).sort(), [["Fence", "Crew A"], ["Gutters", "Crew B"], ["Roof", "Crew A"]]);
});
