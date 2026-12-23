import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";

// Staff rota's By person and Week: By person the shifts from a week back to three weeks ahead, in each person's lane,
// and Week every shift from a week back on, both read on 8 June 2026 at noon, on one install.

test("Staff rota's By person and Week show the shifts of their own spans", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-06-08T12:00:00.000Z") });
  const { gate, ctx, shown } = await freshTemplateApp(context, "shifts", "shifts-lanes");
  const shift = (who, starts, ends) => gate.create(ctx, "shifts", { who, role: "Bar", starts, ends });
  await shift("Ana", "2026-05-31T12:00:00.000Z", "2026-05-31T20:00:00.000Z");
  await shift("Ben", "2026-06-02T12:00:00.000Z", "2026-06-02T20:00:00.000Z");
  await shift("Cy", "2026-06-28T12:00:00.000Z", "2026-06-28T20:00:00.000Z");
  await shift("Dee", "2026-06-30T12:00:00.000Z", "2026-06-30T20:00:00.000Z");
  // Ana's ended 8 days ago, Dee's starts 22 days ahead.
  await context.test("By person shows the shifts from a week back to three weeks ahead", async () => {
    assert.deepEqual(await shown("lanes", "shifts_shown", "who"), ["Ben", "Cy"]);
  });
  await context.test("Week shows every shift from a week back on, however far ahead", async () => {
    assert.deepEqual((await shown("week", "shifts_shown", "who")).sort(), ["Ben", "Cy", "Dee"]);
  });
});
