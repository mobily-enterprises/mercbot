import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { asOwner, day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// The Budget, remade on the ready-made pieces: an app made from the old template takes the new version and keeps every
// category and transaction exactly as they were; this month shows each category's spending against its limit.
const BEFORE = await templateBefore("budgetTemplateBefore.json");

test("an app on the old budget takes the new template and keeps every record where it belongs", async (context) => {
  // Today stands still while the test runs: the records' dates and the screens' "today" are the same day.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { home, ctx, takeUpdate, records, query, shown } = await oldTemplateApp(context, { key: "budget", slug: "budget-update", before: BEFORE });
  const { gate } = home.apps;
  const food = await gate.create(ctx, "budget_categories", { name: "Food", kind: "Needs", monthly_limit: 40000 });
  await gate.create(ctx, "budget_categories", { name: "Salary", kind: "Income" });
  await gate.create(ctx, "transactions", { on: day(0), description: "Shop", category: food.id, direction: "Out", amount: 5000 });
  const before = await records(["budget_categories", "transactions"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["budget_categories", "transactions"]), before, "every record exactly as it was");
  assert.deepEqual((await query("month", "budget_categories_shown")).map((row) => [row.name, row.spent, row.limit]), [["Food", 5000, 40000]]);
  assert.deepEqual(await shown("transactions", "transactions_shown", "description"), ["Shop"]);
});

// This month's categories (the review, 2026-12-11): the store adds a month's spending up into the 100 categories that
// spent most, so a home with more read the rest as having spent nothing; and a transaction that doesn't say In or Out
// showed as money out ("−") everywhere but in what its category had spent.
test("This month says what each category spent: past 100 categories, and money not marked In as money out", async (context) => {
  // Today stands still while the test runs: the records' dates and the screens' "today" are the same day.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const home = await appsHome(cleanupStack(context), { slug: "budget-month" });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, "budget");
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate } = home.apps;
  const month = async () => (await home.apps.runtime.query(ctx, { slug: app.slug, screen: "month", query: "budget_categories_shown" })).records;
  const names = Array.from({ length: 101 }, (_, index) => `Category ${String(index).padStart(3, "0")}`);
  const categories = [
    ...await gate.createMany(ctx, "budget_categories", names.slice(0, 100).map((name) => ({ name, kind: "Needs", monthly_limit: 100000 }))),
    ...await gate.createMany(ctx, "budget_categories", names.slice(100).map((name) => ({ name, kind: "Wants", monthly_limit: 100000 })))
  ];
  await gate.create(ctx, "budget_categories", { name: "Salary", kind: "Income" });
  // Each of the first 100 spent more than the last one, which spent least of all.
  await gate.createMany(ctx, "transactions", categories.slice(0, 100).map((category, index) => ({ on: day(0), description: "Shop", category: category.id, direction: "Out", amount: 1000 + index })));
  await gate.create(ctx, "transactions", { on: day(0), description: "Stamps", category: categories[100].id, direction: "Out", amount: 7 });

  await context.test("the category that spent least, the 101st, has its spending too, and income isn't a category to spend in", async () => {
    const rows = await month();
    assert.equal(rows.length, 101);
    assert.deepEqual(rows.map((row) => row.name), names);
    assert.deepEqual(rows.map((row) => row.spent), [...Array.from({ length: 100 }, (_, index) => 1000 + index), 7]);
  });

  await context.test("a transaction that says neither In nor Out counts as money out, as its list shows it", async () => {
    await gate.create(ctx, "transactions", { on: day(0), description: "Cash, unsorted", category: categories[100].id, amount: 500 });
    assert.equal((await month()).find((row) => row.name === names[100]).spent, 507);
  });
});
