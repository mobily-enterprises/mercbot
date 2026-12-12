import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";
import { day } from "../support/templateTests.mjs";

// Family health's two Coming up lists, read as the owner reads them on a fresh install.

/** Maya, with a health event of each `[kind, days to its next due]`. */
async function dueOn(gate, ctx, rows) {
  const maya = await gate.create(ctx, "family_members", { name: "Maya" });
  for (const [kind, days] of rows) await gate.create(ctx, "health_events", { member: maya.id, on: day(-200), kind, next_due: day(days) });
}

test("Coming up lists what's due from 30 days ago on, soonest first", async (context) => {
  const { gate, ctx, query } = await freshTemplateApp(context, "family_health", "health-due");
  await dueOn(gate, ctx, [["Eyes", -31], ["Dentist", -30], ["Vaccination", -5], ["Appointment", 3], ["Test result", 200]]);
  await gate.create(ctx, "health_events", { member: (await gate.create(ctx, "family_members", { name: "Theo" })).id, on: day(-2), kind: "Illness" });

  const rows = (await query("due", "health_events_shown")).records;
  assert.deepEqual(rows.map((row) => [row.kind, row.next_due]), [["Dentist", day(-30)], ["Vaccination", day(-5)], ["Appointment", day(3)], ["Test result", day(200)]]);
});

test("Family's Coming up lists what's due from today to 120 days on", async (context) => {
  const { gate, ctx, query } = await freshTemplateApp(context, "family_health", "health-people-due");
  await dueOn(gate, ctx, [["Eyes", -1], ["Dentist", 0], ["Vaccination", 120], ["Appointment", 121]]);

  const rows = (await query("people", "health_events_shown")).records;
  assert.deepEqual(rows.map((row) => [row.kind, row.next_due]), [["Dentist", day(0)], ["Vaccination", day(120)]]);
});
