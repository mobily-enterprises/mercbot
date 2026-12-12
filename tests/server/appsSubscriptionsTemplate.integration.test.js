import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { asOwner, day, holdToday, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Subscriptions becomes Bills and subscriptions, with Household bills merged in: an app made from the old template (one
// table of subscriptions, its rows in plain tables) takes the new version with Has updates and keeps every subscription
// exactly as it was, each in its place: the active ones soonest renewal first, the cancelled ones apart, those renewing
// in the next fortnight beside the bills; and it gains the bills, due ones grouped by when.
const BEFORE = await templateBefore("subscriptionsTemplateBefore.json");

test("an app on the old Subscriptions takes Bills and subscriptions and keeps every subscription where it belongs", async (context) => {
  // Today stands still while the test runs: the records' dates and the screens' "today" are the same day.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { home, ctx, app, takeUpdate, shown } = await oldTemplateApp(context, { key: "subscriptions", slug: "subs-update", before: BEFORE });
  const { gate } = home.apps;
  const gym = await gate.create(ctx, "subscriptions", { name: "Gym", cost: 3500, every: "Month", renews: day(4), category: "Fitness", active: true });
  await gate.create(ctx, "subscriptions", { name: "Photo storage", cost: 2999, every: "Year", renews: day(120), category: "Cloud storage", active: true });
  await gate.create(ctx, "subscriptions", { name: "Old news", cost: 900, every: "Month", renews: day(-40), category: "News", active: false });
  const before = (await gate.read(ctx, "subscriptions")).records;

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual((await gate.read(ctx, "subscriptions")).records, before, "every subscription exactly as it was");
  // Subscriptions: the active ones, soonest renewal first; the cancelled one apart; the one renewing in four days beside
  // the bills.
  assert.deepEqual(await shown("subscriptions", "subscriptions_shown", "name"), ["Gym", "Photo storage"]);
  assert.deepEqual(await shown("subscriptions", "subscriptions_shown_2", "name"), ["Old news"]);
  assert.deepEqual(await shown("bills", "subscriptions_shown", "name"), ["Gym"]);
  // Its page, as it was.
  const page = (await home.apps.runtime.query(ctx, { slug: app.slug, screen: "subscription", query: "subscriptions_record", params: { id: String(gym.id) } })).record;
  assert.deepEqual([page.name, page.cost, page.every, page.category], ["Gym", 3500, "Month", "Fitness"]);
  // Bills, new to the app: a late one first, a paid one-off left out.
  await gate.create(ctx, "bills", { name: "Rent", amount: 145000, every: "Month", next_due: day(-2) });
  await gate.create(ctx, "bills", { name: "Water", amount: 9600, every: "Quarter", next_due: day(20) });
  await gate.create(ctx, "bills", { name: "Boiler repair", amount: 18000, every: "Once", next_due: day(-10), paid_last: day(-9) });
  assert.deepEqual(await shown("bills", "bills_shown", "name"), ["Rent", "Water"]);
});

// The review, 2026-12-12: a one-off bill once paid, early or late, leaves Bills and counts in no cost, so it was on no
// screen at all; it waits under Paid one-offs, the latest paid first, as Assets' Retired. A bill that repeats never does.
test("A one-off bill once paid, early or late, waits under Paid one-offs", async (context) => {
  holdToday(context);
  const home = await appsHome(cleanupStack(context), { slug: "bills-paid-once" });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, "subscriptions");
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate, runtime } = home.apps;
  await gate.create(ctx, "bills", { name: "Rent", amount: 145000, every: "Month", next_due: day(20), paid_last: day(-10) });
  await gate.create(ctx, "bills", { name: "Boiler repair", amount: 18000, every: "Once", next_due: day(-10), paid_last: day(-9) });
  await gate.create(ctx, "bills", { name: "Parking permit", amount: 4500, every: "Once", next_due: day(-3), paid_last: day(-3), due_before: day(12) });
  await gate.create(ctx, "bills", { name: "Glasses", amount: 22000, every: "Once", next_due: day(5) });
  const shown = async (name) => (await runtime.query(ctx, { slug: app.slug, screen: "bills", query: name })).records.map((row) => row.name);
  assert.deepEqual(await shown("bills_shown"), ["Glasses", "Rent"]);
  assert.deepEqual(await shown("bills_shown_2"), ["Parking permit", "Boiler repair"], "under Paid one-offs");
});
