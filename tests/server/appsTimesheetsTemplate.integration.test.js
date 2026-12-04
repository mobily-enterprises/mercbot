import assert from "node:assert/strict";
import test from "node:test";
import { day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Timesheets, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("timesheetsTemplateBefore.json");

test("an app on the old Timesheets takes the new template and keeps every record where it belongs", async (context) => {
  // Today stands still while the test runs: the records' dates and the screens' "today" are the same day.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "timesheets", slug: "timesheets-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "time_entries", { person: String(home.userId), worked_on: day(-1), task: "Review", hours: 2 });
  await gate.create(ctx, "time_entries", { worked_on: day(-2), task: "Someone else's", hours: 1 });
  const before = await records(["time_entries"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["time_entries"]), before, "every record exactly as it was");
  assert.deepEqual(await shown("entries", "time_entries_shown_2", "task"), ["Review"]);
  assert.deepEqual(await shown("entries", "time_entries_shown", "task"), ["Review", "Someone else's"]);
});
