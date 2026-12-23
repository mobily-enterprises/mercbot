import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { asOwner } from "../support/templateTests.mjs";

// Daily takings: This month by till, from the 1st, and Takings each week over the last 26 weeks, this one last.

/**
 * `key` installed afresh in a home of its own and published by its owner (Pat), on 8 June 2026 at noon, which stands
 * still while the test runs: their gate ctx, the gate and the app's screens' reads.
 */
async function installed(context, slug, key) {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-06-08T12:00:00.000Z") });
  const home = await appsHome(context, { slug });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, key);
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const read = (screen, query, params = {}) => home.apps.runtime.query(ctx, { slug: app.slug, screen, query, params });
  return { home, ctx, app, gate: home.apps.gate, read };
}

test("This month adds up each till's takings from the 1st, and all of them", async (context) => {
  const { gate, ctx, read } = await installed(context, "takings-month", "takings");
  await gate.create(ctx, "takings", { day: "2026-05-31", till: "Main till", cash: 900 });
  await gate.create(ctx, "takings", { day: "2026-06-01", till: "Main till", cash: 1000, card: 500 });
  await gate.create(ctx, "takings", { day: "2026-06-03", till: "Web shop", card: 4000 });
  await gate.create(ctx, "takings", { day: "2026-06-05", till: "Main till", cash: 2000 });
  const thisMonth = await read("days", "thisMonth");
  assert.deepEqual(thisMonth.totals.map((group) => [group.key, group.total]), [["Web shop", 4000], ["Main till", 3500]], "the largest first");
  assert.equal(thisMonth.grandTotal.total, 7500);
});

test("Takings each week adds up each week's takings over the last 26 whole weeks, from a Monday", async (context) => {
  const { gate, ctx, read } = await installed(context, "takings-weeks", "takings");
  await gate.create(ctx, "takings", { day: "2025-12-07", till: "Main till", cash: 700 });
  await gate.create(ctx, "takings", { day: "2025-12-08", till: "Main till", cash: 800 });
  await gate.create(ctx, "takings", { day: "2025-12-15", till: "Main till", cash: 600 });
  await gate.create(ctx, "takings", { day: "2026-05-31", till: "Main till", cash: 900 });
  await gate.create(ctx, "takings", { day: "2026-06-01", till: "Main till", cash: 1000 });
  await gate.create(ctx, "takings", { day: "2026-06-05", till: "Web shop", card: 2000 });
  const { totals } = await read("trend", "byWeek");
  // The 26 weeks shown start on Monday 15 December 2025, 25 weeks before 8 June 2026's; 31 May is a Sunday, the week
  // before 1 June's.
  assert.deepEqual(totals.map((group) => [group.key, group.total]), [["2025-12-15", 600], ["2026-05-25", 900], ["2026-06-01", 3000]]);
});
