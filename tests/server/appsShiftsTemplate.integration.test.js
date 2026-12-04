import assert from "node:assert/strict";
import test from "node:test";
import { at, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// The Staff rota, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("shiftsTemplateBefore.json");

test("an app on the old the Staff rota takes the new template and keeps every record where it belongs", async (context) => {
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
