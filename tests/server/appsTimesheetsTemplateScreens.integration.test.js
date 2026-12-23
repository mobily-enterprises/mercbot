import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";
import { asMember } from "../support/templateTests.mjs";

// Timesheets' This week and By client, and its Add form, read and pressed as their person does on a fresh install, on
// Wednesday 17 June 2026: the week started on Monday 15 June, the month on 1 June.
const WEDNESDAY = Date.parse("2026-06-17T12:00:00.000Z");

/** Timesheets on a fresh install on that Wednesday, with Kim a member beside its owner, Pat. */
async function timesheets(context, slug) {
  context.mock.timers.enable({ apis: ["Date"], now: WEDNESDAY });
  const app = await freshTemplateApp(context, "timesheets", slug);
  const kim = await asMember(app.home, app.cleanup, "Kim");
  return { ...app, kim };
}

const entry = (values) => ({ task: "Work", hours: 1, ...values });

test("This week adds up each person's hours since Monday, with everyone's total", async (context) => {
  const { gate, ctx, kim, home, query } = await timesheets(context, "timesheets-week");
  const pat = String(home.userId);
  await gate.create(ctx, "time_entries", entry({ person: pat, worked_on: "2026-06-15", hours: 3 }));
  await gate.create(ctx, "time_entries", entry({ person: pat, worked_on: "2026-06-17", hours: 2.5 }));
  await gate.create(ctx, "time_entries", entry({ person: kim.actor.id, worked_on: "2026-06-16", hours: 4 }));
  // Last Sunday is last week's.
  await gate.create(ctx, "time_entries", entry({ person: pat, worked_on: "2026-06-14", hours: 8 }));

  const { totals, grandTotal } = await query("week", "byPerson");
  assert.deepEqual(totals.map((row) => [row.key, row.total]), [[pat, 5.5], [kim.actor.id, 4]]);
  assert.deepEqual([grandTotal.count, grandTotal.total], [3, 9.5]);
});

test("Hours each week adds up the hours of each week of the last twelve", async (context) => {
  const { gate, ctx, query } = await timesheets(context, "timesheets-by-week");
  for (const [worked_on, hours] of [["2026-06-17", 2], ["2026-06-15", 3], ["2026-06-10", 4], ["2026-03-30", 7], ["2026-03-25", 1], ["2026-03-24", 6]]) {
    await gate.create(ctx, "time_entries", entry({ worked_on, hours }));
  }

  // The twelve weeks shown start on Monday 30 March, eleven before this one's: 24 and 25 March, of a week only part of
  // which would be shown, are left out.
  const { totals } = await query("week", "byWeek");
  assert.deepEqual(totals.map((row) => [row.key, row.total]), [["2026-03-30", 7], ["2026-06-08", 4], ["2026-06-15", 5]]);
});

test("By client adds up this month's billable work by client, each entry worth its hours times its rate", async (context) => {
  const { gate, ctx, query } = await timesheets(context, "timesheets-clients");
  const northwind = await gate.create(ctx, "organisations", { name: "Northwind" });
  const acme = await gate.create(ctx, "organisations", { name: "Acme" });
  await gate.create(ctx, "time_entries", entry({ client: northwind.id, worked_on: "2026-06-02", hours: 2, rate: 7500, billable: true }));
  await gate.create(ctx, "time_entries", entry({ client: northwind.id, worked_on: "2026-06-16", hours: 1.5, rate: 6000, billable: true }));
  await gate.create(ctx, "time_entries", entry({ client: acme.id, worked_on: "2026-06-10", hours: 3, rate: 5000, billable: true }));
  // Not billable, and billable but last month.
  await gate.create(ctx, "time_entries", entry({ client: acme.id, worked_on: "2026-06-11", hours: 5, rate: 5000, billable: false }));
  await gate.create(ctx, "time_entries", entry({ client: northwind.id, worked_on: "2026-05-29", hours: 4, rate: 7500, billable: true }));

  const { totals, grandTotal } = await query("clients", "byClient");
  assert.deepEqual(totals.map((row) => [row.label, row.count, row.total]), [["Northwind", 2, 24000], ["Acme", 1, 15000]]);
  assert.deepEqual([grandTotal.count, grandTotal.total], [3, 39000]);
});

test("An entry added from Time is the person's own, dated today and billable", async (context) => {
  const { app, home, ctx, runtime, query } = await timesheets(context, "timesheets-add");
  await runtime.action(ctx, { slug: app.slug, version: "live", screen: "entries", path: "content/2/content/0/buttons/0/do", values: { task: "Design review", hours: 2 } });

  const [made] = (await query("entries", "time_entries_shown")).records;
  assert.deepEqual([made.task, made.hours, made.person?.id, made.worked_on, made.billable], ["Design review", 2, String(home.userId), "2026-06-17", true]);
  assert.deepEqual((await query("entries", "time_entries_shown_2")).records.map((row) => row.task), ["Design review"], "under Mine too");
});
