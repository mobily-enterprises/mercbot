import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";
import { at, day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// The Staff rota, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("shiftsTemplateBefore.json");

test("an app on the old Staff rota takes the new template and keeps every record where it belongs", async (context) => {
  // Today stands still while the test runs: the records' dates and the screens' "today" are the same day.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "shifts", slug: "shifts-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "shifts", { who: "Sam", role: "Kitchen", starts: at(1), ends: at(1.3), status: "Planned" });
  await gate.create(ctx, "shifts", { who: "Kai", role: "Bar", starts: at(-10), ends: at(-9.7), status: "Confirmed" });
  const before = await records(["shifts"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["shifts"]), before, "every record exactly as it was");
  assert.deepEqual(await shown("today", "shifts_shown", "who"), ["Sam"]);
});

// A shift ends after it starts, however it's saved (shift_times, as Room bookings' rule): a night shift typed 22:00 to
// 06:00 on one date ended before it started, and the Shifts list, which keeps shifts that haven't ended, never showed it.
// Its end is on the next day, which the refusal and the End field's hint say. The rule's own tests (in the template) try
// each case; this is the one that shows the gate runs it.
test("the Staff rota refuses a shift that ends before it starts, saying a night shift ends on the next day", async (context) => {
  const { gate, ctx } = await freshTemplateApp(context, "shifts", "shifts-times");
  const words = "A shift ends after it starts: for a night shift, set its end on the next day.";
  await assert.rejects(gate.create(ctx, "shifts", { who: "Sam", starts: "2026-06-08T22:00:00.000Z", ends: "2026-06-08T06:00:00.000Z" }), { code: "apps_rule_refused", message: words });
});

test("a night shift ending the next morning is kept and listed under Shifts", async (context) => {
  const { gate, ctx, query: read } = await freshTemplateApp(context, "shifts", "shifts-night");
  await gate.create(ctx, "shifts", { who: "Kai", role: "Bar", starts: `${day(0)}T22:00:00.000Z`, ends: `${day(1)}T06:00:00.000Z` });
  assert.deepEqual((await read("today", "shifts_shown")).records.map((row) => row.who), ["Kai"]);
});
