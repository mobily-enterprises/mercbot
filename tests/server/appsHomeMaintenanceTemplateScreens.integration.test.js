import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";
import { day } from "../support/templateTests.mjs";

// Home maintenance's Spending and Calendar, read as the owner reads them on a fresh install.

/** Each `[task, area, days to its next due or null, last cost]`. */
async function jobs(gate, ctx) {
  for (const [task, area, due, cost] of [["Boiler service", "Heating", 40, 9500], ["Bleed radiators", "Heating", 10, 1500], ["Clear the gutters", "Roof and gutters", -3, 6000], ["Fit the attic ladder", "Other", null, 12000]]) {
    await gate.create(ctx, "home_jobs", { task, area, every_months: due === null ? 0 : 12, ...(due === null ? {} : { next_due: day(due) }), cost });
  }
}

test("Spending adds up each area's last cost, with a grand total", async (context) => {
  const { gate, ctx, query } = await freshTemplateApp(context, "home_maintenance", "maintenance-spending");
  await jobs(gate, ctx);
  const { totals, grandTotal } = await query("spending", "byArea");
  assert.deepEqual(totals.map((row) => [row.key, row.count, row.total]), [["Other", 1, 12000], ["Heating", 2, 11000], ["Roof and gutters", 1, 6000]]);
  assert.equal(grandTotal.total, 29000);
});

test("Calendar puts each job on its next due date", async (context) => {
  const { gate, ctx, query } = await freshTemplateApp(context, "home_maintenance", "maintenance-calendar");
  await jobs(gate, ctx);
  const rows = (await query("calendar", "home_jobs_shown")).records;
  assert.deepEqual(rows.map((row) => [row.task, row.next_due ?? null]), [["Clear the gutters", day(-3)], ["Bleed radiators", day(10)], ["Boiler service", day(40)], ["Fit the attic ladder", null]]);
});
