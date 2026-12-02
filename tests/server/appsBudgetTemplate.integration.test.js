import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// The Budget, remade on the ready-made pieces: an app made from the old template takes the new version and keeps every
// category and transaction exactly as they were; this month shows each category's spending against its limit.
const BEFORE = await templateBefore("budgetTemplateBefore.json");

test("an app on the old budget takes the new template and keeps every record where it belongs", async (context) => {
  // Today stands still while the test runs: the records' dates and the screens' "today" are the same day.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "budget", slug: "budget-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const food = await gate.create(ctx, "budget_categories", { name: "Food", kind: "Needs", monthly_limit: 40000 });
  await gate.create(ctx, "budget_categories", { name: "Salary", kind: "Income" });
  await gate.create(ctx, "transactions", { on: day(0), description: "Shop", category: food.id, direction: "Out", amount: 5000 });
  const read = async () => Object.fromEntries(await Promise.all(["budget_categories", "transactions"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual((await query("month", "budget_categories_shown")).map((row) => [row.name, row.spent, row.limit]), [["Food", 5000, 40000]]);
  assert.deepEqual(await shown("transactions", "transactions_shown", "description"), ["Shop"]);
});
