import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";
import { earlierTransactionsEnded } from "../support/testDatabase.mjs";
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

// mark_followed_up reads the changed events as its watch passed them, put away ones too: a later visit noted, then put
// away before the job ran, no longer follows up the earlier one, which stays on Due.
test("a later visit noted and put away before mark_followed_up runs leaves the earlier one on Due", async (context) => {
  const { home, gate, ctx, query } = await freshTemplateApp(context, "family_health", "health-put-away");
  const { scripts, watches } = home.apps;
  const maya = await gate.create(ctx, "family_members", { name: "Maya" });
  await gate.create(ctx, "health_events", { member: maya.id, on: day(-200), kind: "Dentist", next_due: day(-5) });
  const later = await gate.create(ctx, "health_events", { member: maya.id, on: day(-1), kind: "Dentist", next_due: day(180) });
  const marked = async () => {
    await earlierTransactionsEnded(home.knex);
    await scripts.runDue({ matchChanges: watches.matchChanges });
  };
  const due = async () => (await query("due", "health_events_shown")).records.map((row) => row.next_due);
  await marked();
  assert.deepEqual(await due(), [day(180)], "the later visit follows up the earlier one");

  await gate.update(ctx, "health_events", later.id, { notes: "Noted twice by mistake" });
  await gate.markObsolete(ctx, "health_events", later.id);
  await marked();
  assert.deepEqual(await due(), [day(-5)]);
});
