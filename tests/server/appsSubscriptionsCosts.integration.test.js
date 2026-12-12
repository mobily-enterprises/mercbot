import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { asOwner } from "../support/templateTests.mjs";

// Bills and subscriptions' Costs: what each bill and running subscription costs a month (a week's 52 a year over 12, a
// quarter's over 3, a year's over 12, a one-off nothing), added up by how often bills are paid and by kind.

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

/** One bill paid each way (a week, month, quarter, year and once) and four subscriptions, Gym's cancelled. */
async function billsAndSubscriptions(gate, ctx) {
  const bill = (name, every, amount) => gate.create(ctx, "bills", { name, every, amount, next_due: "2026-06-20" });
  await bill("Milk", "Week", 1200);
  await bill("Rent", "Month", 10000);
  await bill("Water", "Quarter", 9000);
  await bill("Insurance", "Year", 12000);
  await bill("Repair", "Once", 5000);
  const subscription = (name, every, cost, category, active) => gate.create(ctx, "subscriptions", { name, every, cost, category, active, renews: "2026-06-20" });
  await subscription("Films", "Month", 1500, "Streaming", true);
  await subscription("Songs", "Year", 12000, "Music", true);
  await subscription("Paper", "Week", 300, "News", true);
  await subscription("Gym", "Week", 600, "Fitness", false);
}

test("Each bill and subscription costs its share a month, by how often it's paid", async (context) => {
  const { gate, ctx, read } = await installed(context, "subscriptions-per-month", "subscriptions");
  await billsAndSubscriptions(gate, ctx);
  const bills = (await read("bills", "bills_shown")).records;
  assert.deepEqual(bills.map((row) => [row.name, row.per_month]).sort(), [["Insurance", 1000], ["Milk", 5200], ["Rent", 10000], ["Repair", 0], ["Water", 3000]]);
  const running = (await read("subscriptions", "subscriptions_shown")).records;
  const cancelled = (await read("subscriptions", "subscriptions_shown_2")).records;
  assert.deepEqual([...running, ...cancelled].map((row) => [row.name, row.per_month]).sort(), [["Films", 1500], ["Gym", 2600], ["Paper", 1300], ["Songs", 1000]]);
});

test("Costs adds up the bills a month by how often they're paid, and the running subscriptions by kind", async (context) => {
  const { gate, ctx, read } = await installed(context, "subscriptions-costs", "subscriptions");
  await billsAndSubscriptions(gate, ctx);
  const byHowOften = await read("costs", "bills");
  assert.deepEqual(byHowOften.totals.map((group) => [group.key, group.total]).sort(), [["Month", 10000], ["Quarter", 3000], ["Week", 5200], ["Year", 1000]]);
  assert.equal(byHowOften.grandTotal.total, 19200);
  const byKind = await read("costs", "subs");
  assert.deepEqual(byKind.totals.map((group) => [group.key, group.total]).sort(), [["Music", 1000], ["News", 1300], ["Streaming", 1500]]);
  assert.equal(byKind.grandTotal.total, 3800);
});
