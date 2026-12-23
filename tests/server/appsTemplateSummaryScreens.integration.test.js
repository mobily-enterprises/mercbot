import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { asOwner } from "../support/templateTests.mjs";

// The ready-made apps' screens that add up (the data gate's grouped queries, on the test database): Asset register's
// Summary, Budget's By month, This month and category page, Helpdesk's Resolved each week, Car log's vehicle page and
// Costs, Chores' Points and Leave's Summary, each
// over records of its own made for it, some of them outside what the screen counts. Each runs on 17 June 2026 (a
// Wednesday), on a clock that stands still once the app is installed.
const TODAY = Date.parse("2026-06-17T12:00:00.000Z");

/** A home of its own with `templateKey`'s app installed and published, today held at TODAY: its gate, ctx and queries. */
async function installed(context, slug, templateKey) {
  const home = await appsHome(cleanupStack(context), { slug });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, templateKey);
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  context.mock.timers.enable({ apis: ["Date"], now: TODAY });
  const query = (screen, name, params = {}) => home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params });
  /** A grouped query's groups, each [its label, its count or total], and its grand total when it has one. */
  const groups = async (screen, name, measure, params = {}) => {
    const answer = await query(screen, name, params);
    return { groups: answer.totals.map((group) => [group.label ?? group.key, group[measure]]), grandTotal: answer.grandTotal?.[measure] ?? null };
  };
  return { home, gate: home.apps.gate, ctx, groups };
}

test("Asset register's Summary counts the assets of each kind and adds up their cost by status", async (context) => {
  const { gate, ctx, groups } = await installed(context, "assets-summary", "assets");
  await gate.create(ctx, "assets", { name: "MacBook", kind: "Laptop", status: "In use", cost: 239900 });
  await gate.create(ctx, "assets", { name: "Pixel", kind: "Phone", status: "In use", cost: 69900 });
  await gate.create(ctx, "assets", { name: "Old phone", kind: "Phone", status: "In storage", cost: 10000 });
  await gate.create(ctx, "assets", { name: "Old chair", kind: "Furniture", status: "Retired", cost: 54900 });
  assert.deepEqual(await groups("summary", "byKind", "count"), { groups: [["Phone", 2], ["Furniture", 1], ["Laptop", 1]], grandTotal: null });
  assert.deepEqual(await groups("summary", "value", "total"), { groups: [["In use", 309800], ["Retired", 54900], ["In storage", 10000]], grandTotal: 374700 });
});

test("Budget's By month adds up each month's money out and money in over the last year, an older month left out", async (context) => {
  const { gate, ctx, groups } = await installed(context, "budget-trend", "budget");
  const food = await gate.create(ctx, "budget_categories", { name: "Food", kind: "Needs", monthly_limit: 40000 });
  const pay = await gate.create(ctx, "budget_categories", { name: "Salary", kind: "Income" });
  await gate.create(ctx, "transactions", { on: "2026-06-03", description: "Shop", category: food.id, direction: "Out", amount: 3000 });
  await gate.create(ctx, "transactions", { on: "2026-06-10", description: "Market", category: food.id, direction: "Out", amount: 2000 });
  await gate.create(ctx, "transactions", { on: "2026-05-20", description: "Shop", category: food.id, direction: "Out", amount: 4000 });
  await gate.create(ctx, "transactions", { on: "2026-06-01", description: "June pay", category: pay.id, direction: "In", amount: 285000 });
  // 2 June 2025 is 380 days before today: past the year By month adds up.
  await gate.create(ctx, "transactions", { on: "2025-06-02", description: "Last year's shop", category: food.id, direction: "Out", amount: 9999 });
  await gate.create(ctx, "transactions", { on: "2025-06-02", description: "Last year's pay", category: pay.id, direction: "In", amount: 270000 });
  assert.deepEqual(await groups("trend", "spent", "total"), { groups: [["May 2026", 4000], ["Jun 2026", 5000]], grandTotal: null });
  assert.deepEqual(await groups("trend", "earned", "total"), { groups: [["Jun 2026", 285000]], grandTotal: null });
});

// By month draws whole months, this one and the eleven before it, as Car log's Costs each month does: a bar for a month a
// year ago that only counts its last days would sit beside this month's as if it were a whole month.
test("Budget's By month counts whole months only, the last twelve", async (context) => {
  const { gate, ctx, groups } = await installed(context, "budget-months", "budget");
  const food = await gate.create(ctx, "budget_categories", { name: "Food", kind: "Needs", monthly_limit: 40000 });
  // 20 June 2025 is within 365 days of today, but in June 2025, a month before the last twelve.
  await gate.create(ctx, "transactions", { on: "2025-06-20", description: "Shop", category: food.id, direction: "Out", amount: 5000 });
  await gate.create(ctx, "transactions", { on: "2025-07-01", description: "Shop", category: food.id, direction: "Out", amount: 3000 });
  assert.deepEqual(await groups("trend", "spent", "total"), { groups: [["Jul 2025", 3000]], grandTotal: null });
});

// Resolved each week draws the last twelve weeks, this one included, so a desk running for years draws twelve points
// and reads twelve weeks of tickets, never its whole history.
test("Helpdesk's Resolved each week counts the last twelve weeks", async (context) => {
  const { gate, ctx, groups } = await installed(context, "helpdesk-weeks", "helpdesk");
  // 18 March 2026 is 13 weeks before today's week; 16 June 2026 is in it.
  await gate.create(ctx, "tickets", { title: "Old printer", status: "Resolved", resolved_on: "2026-03-18" });
  await gate.create(ctx, "tickets", { title: "Wifi", status: "Resolved", resolved_on: "2026-06-16" });
  const { groups: weeks } = await groups("summary", "byWeek", "count");
  assert.deepEqual(weeks.map(([, count]) => count), [1]);
});

// A transaction that says neither In nor Out shows as money out ("−") on its lists, so the screens that add up money out
// count it too: anything not marked In.
test("Budget counts a transaction marked neither In nor Out as money out on This month, By month and its category's page", async (context) => {
  const { gate, ctx, groups } = await installed(context, "budget-unmarked", "budget");
  const food = await gate.create(ctx, "budget_categories", { name: "Food", kind: "Needs", monthly_limit: 40000 });
  await gate.create(ctx, "transactions", { on: "2026-06-03", description: "Shop", category: food.id, direction: "Out", amount: 3000 });
  await gate.create(ctx, "transactions", { on: "2026-06-10", description: "Cash, unsorted", category: food.id, amount: 700 });
  await gate.create(ctx, "transactions", { on: "2026-06-12", description: "Refund", category: food.id, direction: "In", amount: 1000 });
  await context.test("This month's chart of what each category spent", async () => {
    assert.deepEqual(await groups("month", "spent", "total"), { groups: [["Food", 3700]], grandTotal: 3700 });
  });
  await context.test("By month's money out", async () => {
    assert.deepEqual(await groups("trend", "spent", "total"), { groups: [["Jun 2026", 3700]], grandTotal: null });
  });
  await context.test("the category's page, what it spent this month", async () => {
    assert.deepEqual(await groups("category", "spent", "total", { id: String(food.id) }), { groups: [["Food", 3700]], grandTotal: null });
  });
});

test("Car log's vehicle page adds up that vehicle's last year by kind, and Costs every vehicle's by month and by kind", async (context) => {
  const { gate, ctx, groups } = await installed(context, "car-log-costs", "car_log");
  const blue = await gate.create(ctx, "vehicles", { name: "Blue car" });
  const van = await gate.create(ctx, "vehicles", { name: "Van" });
  await gate.create(ctx, "vehicle_events", { vehicle: blue.id, on: "2026-06-01", kind: "Fuel", cost: 6000 });
  await gate.create(ctx, "vehicle_events", { vehicle: blue.id, on: "2026-05-10", kind: "Fuel", cost: 4000 });
  await gate.create(ctx, "vehicle_events", { vehicle: blue.id, on: "2026-03-01", kind: "Service", cost: 18000 });
  // 1 May 2025 is more than 365 days before today: past the year both screens add up.
  await gate.create(ctx, "vehicle_events", { vehicle: blue.id, on: "2025-05-01", kind: "Repair", cost: 50000 });
  await gate.create(ctx, "vehicle_events", { vehicle: van.id, on: "2026-06-05", kind: "Fuel", cost: 3000 });

  await context.test("the vehicle's page: its own entries of the last year, by kind", async () => {
    assert.deepEqual(await groups("vehicle", "spent", "total", { id: String(blue.id) }), { groups: [["Service", 18000], ["Fuel", 10000]], grandTotal: 28000 });
  });
  await context.test("Costs: every vehicle's entries of the last year, by month and by kind", async () => {
    assert.deepEqual(await groups("costs", "byMonth", "total"), { groups: [["Mar 2026", 18000], ["May 2026", 4000], ["Jun 2026", 9000]], grandTotal: null });
    assert.deepEqual(await groups("costs", "byKind", "total"), { groups: [["Service", 18000], ["Fuel", 13000]], grandTotal: 31000 });
  });
});

// Costs each month draws whole months, this one and the eleven before it: a bar for a month a year ago that only counts
// its last days would sit beside this month's as if it were a whole month. By kind keeps the last 365 days.
test("Car log's Costs each month counts whole months only, the last twelve", async (context) => {
  const { gate, ctx, groups } = await installed(context, "car-log-months", "car_log");
  const blue = await gate.create(ctx, "vehicles", { name: "Blue car" });
  // 20 June 2025 is within 365 days of today, but in June 2025, a month before the last twelve.
  await gate.create(ctx, "vehicle_events", { vehicle: blue.id, on: "2025-06-20", kind: "Fuel", cost: 5000 });
  await gate.create(ctx, "vehicle_events", { vehicle: blue.id, on: "2025-07-01", kind: "Service", cost: 12000 });
  assert.deepEqual(await groups("costs", "byMonth", "total"), { groups: [["Jul 2025", 12000]], grandTotal: null });
  assert.deepEqual(await groups("costs", "byKind", "total"), { groups: [["Service", 12000], ["Fuel", 5000]], grandTotal: 17000 });
});

test("Chores' Points adds up each child's approved chores, this week's and all time, never a chore only ticked done", async (context) => {
  const { gate, ctx, groups } = await installed(context, "chores-points", "chores");
  // This week starts on Monday 15 June.
  await gate.create(ctx, "chores", { task: "Tidy up", who: "Maya", points: 5, due: "2026-06-16", status: "Approved" });
  await gate.create(ctx, "chores", { task: "Wash the car", who: "Maya", points: 8, due: "2026-06-08", status: "Approved" });
  await gate.create(ctx, "chores", { task: "Feed the cat", who: "Maya", points: 3, due: "2026-06-16", status: "Done" });
  await gate.create(ctx, "chores", { task: "Water plants", who: "Theo", points: 2, due: "2026-06-17", status: "Approved" });
  await gate.create(ctx, "chores", { task: "Lay the table", who: "Theo", points: 4, due: "2026-06-17", status: "To do" });
  assert.deepEqual(await groups("points", "week", "total"), { groups: [["Maya", 5], ["Theo", 2]], grandTotal: null });
  assert.deepEqual(await groups("points", "ever", "total"), { groups: [["Maya", 13], ["Theo", 2]], grandTotal: null });
});

test("Leave's Summary counts the requests of each status", async (context) => {
  const { gate, ctx, groups } = await installed(context, "leave-summary", "leave");
  await gate.create(ctx, "leave_requests", { person: "Ana", from: "2026-06-22", to: "2026-06-24", status: "Pending" });
  await gate.create(ctx, "leave_requests", { person: "Bo", from: "2026-06-29", to: "2026-06-29", status: "Pending" });
  await gate.create(ctx, "leave_requests", { person: "Cy", from: "2026-05-04", to: "2026-05-08", status: "Approved" });
  await gate.create(ctx, "leave_requests", { person: "Di", from: "2026-07-06", to: "2026-07-10", status: "Declined" });
  assert.deepEqual(await groups("summary", "byStatus", "count"), { groups: [["Pending", 2], ["Approved", 1], ["Declined", 1]], grandTotal: null });
});

// Habits' Weeks counts this week's ticks of each habit, from Monday, and draws the days done each week over the last
// twelve weeks; a habit's page leads with all its days done (its Ticks).
test("Habits' Weeks counts this week's ticks by habit and each of the last twelve weeks, and a habit's page all its days", async (context) => {
  const { home, gate, ctx, groups } = await installed(context, "habits-weeks", "habits");
  const walk = await gate.create(ctx, "habits", { name: "Walk", per_week: 5, active: true });
  const read = await gate.create(ctx, "habits", { name: "Read", per_week: 7, active: true });
  // Today is Wednesday 17 June 2026: this week started on Monday the 15th; the twelve weeks drawn start on 30 March.
  for (const day of ["2026-06-15", "2026-06-16", "2026-06-12", "2026-03-29"]) await gate.create(ctx, "habit_checks", { habit: walk.id, day });
  await gate.create(ctx, "habit_checks", { habit: read.id, day: "2026-06-17" });
  assert.deepEqual(await groups("week", "thisWeek", "count"), { groups: [["Walk", 2], ["Read", 1]], grandTotal: null });
  const { groups: weeks } = await groups("week", "byWeek", "count");
  assert.deepEqual(weeks.map(([, count]) => count), [1, 3], "the week of 8 June, then this one; 29 March is past the twelve weeks");
  const table = (await home.apps.registry.loadTables(home.options)).find((entry) => entry.key === "habits");
  const ticks = table.fields.find((field) => field.key === "ticks").id;
  const name = table.fields.find((field) => field.key === "name").id;
  const rows = (await gate.read(ctx, "habits")).records;
  assert.deepEqual(Object.fromEntries(rows.map((row) => [row[name], row[ticks]])), { Walk: 4, Read: 1 });
});

test("Customer orders' Summary counts each month's orders, a cancelled one left out, and the units of each product", async (context) => {
  const { gate, ctx, groups } = await installed(context, "orders-summary", "orders");
  const tea = await gate.create(ctx, "products", { name: "Tea", price: 500, active: true });
  const may = await gate.create(ctx, "orders", { number: "1001", ordered_on: "2026-05-20", status: "Delivered" });
  const june = await gate.create(ctx, "orders", { number: "1002", ordered_on: "2026-06-05", status: "Paid" });
  const cancelled = await gate.create(ctx, "orders", { number: "1003", ordered_on: "2026-06-10", status: "Cancelled" });
  await gate.create(ctx, "order_lines", { order: may.id, product: tea.id, quantity: 2 });
  await gate.create(ctx, "order_lines", { order: june.id, product: tea.id, quantity: 1 });
  await gate.create(ctx, "order_lines", { order: cancelled.id, product: tea.id, quantity: 4 });
  assert.deepEqual(await groups("summary", "byMonth", "count"), { groups: [["May 2026", 1], ["Jun 2026", 1]], grandTotal: null });
  assert.deepEqual((await groups("summary", "byProduct", "total")).groups, [["Tea", 7]]);
});
