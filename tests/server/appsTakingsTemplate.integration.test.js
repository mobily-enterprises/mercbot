import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { asOwner, day, holdToday, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Daily takings, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("takingsTemplateBefore.json");

test("an app on the old Daily takings takes the new template and keeps every record where it belongs", async (context) => {
  // Today stands still while the test runs: the records' dates and the screens' "today" are the same day.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { home, ctx, takeUpdate, records, query } = await oldTemplateApp(context, { key: "takings", slug: "takings-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "takings", { day: day(-2), till: "Main till", cash: 1000, card: 2000 });
  await gate.create(ctx, "takings", { day: day(-1), till: "Web shop", card: 5000 });
  const before = await records(["takings"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  // Each cash-up keeps its till and day as one value from now on (Till and day, below), filled by the update.
  const tillDay = (await home.apps.registry.loadTables(home.options)).find((table) => table.key === "takings").fields.find((field) => field.key === "till_day").id;
  const after = (await records(["takings"])).takings;
  assert.deepEqual(after.map(({ [tillDay]: _key, ...record }) => record), before.takings, "every record exactly as it was");
  assert.deepEqual(after.map((record) => record[tillDay]).sort(), [`Main till:${day(-2)}`, `Web shop:${day(-1)}`]);
  assert.deepEqual((await query("days", "takings_shown")).map((row) => [row.till, row.total]), [["Web shop", 5000], ["Main till", 3000]]);
});

// "Takings each month" adds up each cash-up's total, a calculated field the data gate works out from the records
// themselves, a page at a time, and refuses past 5,000 of them (dataGate.js CALCULATED_TOTALS_MAX). Over every cash-up
// ever, a shop cashing up four tills lost the chart for good in under four years, and read 25 pages a visit before
// that. It adds up the last two years: four tills' 2,924 cash-ups at most.
test("Takings each month adds up the last two years of cash-ups, never every one ever", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const takingsHome = await appsHome(context, { slug: "takings-months" });
  const { apps: home, options } = takingsHome;
  const ctx = await asOwner(takingsHome);
  const { app, errors } = await home.installTemplate(ctx, "takings");
  assert.deepEqual(errors, []);
  await home.apps.publish(ctx.actor, app.slug, { canManage: true }, options);
  await home.gate.create(ctx, "takings", { day: day(-1100), till: "Main till", cash: 1000 });
  await home.gate.create(ctx, "takings", { day: day(-1), till: "Main till", cash: 2000, card: 500 });
  const months = (await home.runtime.query(ctx, { slug: app.slug, screen: "trend", query: "byMonth" })).totals;
  assert.deepEqual(months.map((group) => group.total), [2500]);
});

// A till is cashed up once a day (one_cash_up_a_day, as Habit tracker's one tick a day): a second cash-up of a till on a
// day it's cashed up was kept, and the day's takings, This month and the charts counted it twice. The rule refuses it in
// one read; the table's till and day are unique together (D-334), held under a lock, so two sent at the same moment,
// which both pass the read, keep one: here they're held together once both have, as they'd be at the same moment.
test("Daily takings refuses a second cash-up of a till on a day it's cashed up, and keeps another till's", async (context) => {
  holdToday(context);
  const takingsHome = await appsHome(context, { slug: "takings-once" });
  const ctx = await asOwner(takingsHome);
  const { app, errors } = await takingsHome.apps.installTemplate(ctx, "takings");
  assert.deepEqual(errors, []);
  await takingsHome.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, takingsHome.options);
  const { gate } = takingsHome.apps;
  const first = await gate.create(ctx, "takings", { day: day(-1), till: "Main till", cash: 1000 });
  await assert.rejects(gate.create(ctx, "takings", { day: day(-1), till: "Main till", card: 2000 }), { code: "apps_rule_refused", message: "This till is already cashed up for that day: open that cash-up to change it." });
  await gate.create(ctx, "takings", { day: day(-1), till: "Web shop", card: 2000 });
  await gate.create(ctx, "takings", { day: day(0), till: "Main till", cash: 500 });
  await gate.update(ctx, "takings", first.id, { cash: 1200 });
  await assert.rejects(gate.update(ctx, "takings", first.id, { day: day(0) }), { code: "apps_rule_refused", message: "This till is already cashed up for that day: open that cash-up to change it." });

  const waiting = [];
  const together = appsParts(takingsHome, {
    beforeSave: async (...args) => {
      const values = await takingsHome.apps.scripts.beforeSave(...args);
      await new Promise((resolve) => {
        waiting.push(resolve);
        if (waiting.length === 2) waiting.splice(0).forEach((release) => release());
      });
      return values;
    }
  }).gate;
  const both = await Promise.allSettled([1, 2].map((cash) => together.create(ctx, "takings", { day: day(-5), till: "Second till", cash })));
  assert.deepEqual(both.map((outcome) => outcome.status).sort(), ["fulfilled", "rejected"], JSON.stringify(both));
  const refused = both.find((outcome) => outcome.status === "rejected").reason;
  assert.deepEqual([refused.status, refused.code, refused.message], [409, "apps_unique_together_taken", "Till and Date: another record already has these together, and each record's must be different."]);
  assert.equal((await gate.read(ctx, "takings")).records.length, 4);
});
