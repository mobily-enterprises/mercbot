import assert from "node:assert/strict";
import test from "node:test";
import { describeRun, nextRunAt, scheduleProblem } from "../../packages/bots/src/server/routineSchedule.js";

// Routine schedules: five-field cron, a real time zone, at most every 10 minutes.
test("valid schedules pass and invalid ones say why", () => {
  assert.equal(scheduleProblem("*/10 8-21 * * *", "Europe/Rome"), "");
  assert.equal(scheduleProblem("0 9 * * 1", "UTC"), "");
  assert.equal(scheduleProblem("*/5 * * * *", "UTC"), "Routines can run at most every 10 minutes.");
  assert.equal(scheduleProblem("0 0 9 * * 1", "UTC"), "The cron pattern needs exactly five fields: minute hour day month weekday.");
  assert.equal(scheduleProblem("0 9 * * 1", "Mars/Base"), "\"Mars/Base\" isn't a time zone name like Europe/London or UTC.");
  assert.equal(scheduleProblem("99 9 * * 1", "UTC"), "That cron pattern doesn't work: CronPattern: Invalid value for minute: 99");
});

test("the next run is counted from now in the routine's time zone", () => {
  const after = new Date("2026-10-24T16:31:00Z");
  assert.equal(nextRunAt("*/10 * * * *", "UTC", after), "2026-10-24T16:40:00.000Z");
  assert.equal(nextRunAt("0 9 * * 1", "Europe/London", after), "2026-10-26T09:00:00.000Z");
});

// Mercbot writes British English (help/WRITING.md): a run's time is the day before the month, on a 24-hour clock.
test("a run's time is said in British English, in the routine's time zone", () => {
  assert.equal(describeRun(new Date("2026-10-24T16:40:00Z"), "UTC"), "Saturday 24 October at 16:40 UTC");
  assert.equal(describeRun(new Date("2026-10-24T08:05:00Z"), "Europe/Rome"), "Saturday 24 October at 10:05 CEST");
});

test("a schedule that runs twice within 10 minutes anywhere in its week is refused, whenever it's checked", (context) => {
  // At 16:32 its next four runs are ten minutes apart (17:00 to 17:30); 17:30 and 17:31 come only after them.
  context.mock.timers.enable({ apis: ["Date"], now: new Date("2026-10-24T16:32:00Z") });
  assert.equal(scheduleProblem("0,10,20,30,31 * * * *", "UTC"), "Routines can run at most every 10 minutes.");
  // On Mondays only, at 09:00 and 09:05: checked on a Tuesday, with the week's other runs between.
  assert.equal(scheduleProblem("0,5 9 * * 1", "UTC"), "Routines can run at most every 10 minutes.");
  assert.equal(scheduleProblem("0 9,21 * * *", "UTC"), "");
});
