import assert from "node:assert/strict";
import test from "node:test";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { asOwner, day } from "../support/templateTests.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Pocket money's balances, Budget's month and Habits' week on the real store (appsTemplateTotals.test.js runs Budget's
// and Habits' scripts in the sandbox): each adds up in the database, so a screen of them sends as many statements over a
// long history as over a few records, and a balance past a page of records is still every record's.
async function homeWith(context, slug, templateKey) {
  // Today stands still while the test runs: the records' days and the screens' "today", "this week" and "this month" agree.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug, knex, records: await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } } });
  const ctx = await asOwner(home);
  const { app } = await home.apps.installTemplate(ctx, templateKey);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const tables = await home.apps.registry.loadTables(home.options);
  const ids = (table) => Object.fromEntries(tables.find((entry) => entry.key === table).fields.map((field) => [field.key, field.id]));
  /** `count` rows of `table` at once, each from `make(index)` by field key, as a spreadsheet's cells ("1.00" is $1.00). */
  const add = (table, count, make) => {
    const id = ids(table);
    return home.apps.gate.importRecords(ctx, table, Array.from({ length: count }, (_, index) => Object.fromEntries(Object.entries(make(index)).map(([key, value]) => [id[key], value]))));
  };
  const query = async (screen, name) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name })).records;
  const counted = (screen, name) => queriesDuring(knex, () => query(screen, name));
  return { gate: home.apps.gate, ctx, add, query, counted };
}

// Its balances are roll-ups on each child (money in, and spent), kept by the store as moves are made: the children's
// list sends the same statements over 304 moves as over 4, and every move counts, past a page, Spent taken off.
test("Pocket money's balances add up every one of 304 money moves on the store, spending taken off, in the same statements", async (context) => {
  const { gate, ctx, add, query, counted } = await homeWith(context, "pocket-money-totals", "pocket_money");
  const maya = await gate.create(ctx, "kids", { name: "Maya", goal: 50000 });
  const theo = await gate.create(ctx, "kids", { name: "Theo" });
  await add("money_moves", 4, (index) => ({ kid: index % 2 ? theo.id : maya.id, on: day(-index), kind: "Allowance", amount: "1.00" }));
  await query("kids", "kids_shown");
  const few = await counted("kids", "kids_shown");
  await add("money_moves", 300, (index) => ({ kid: maya.id, on: day(-index), kind: index % 3 ? "Allowance" : "Spent", amount: "1.00" }));
  assert.equal(await counted("kids", "kids_shown"), few, "300 more moves send no more statements");
  // Maya: 2 allowances, then 200 more and 100 spent, of $1.00 each. Theo: 2 allowances.
  assert.deepEqual((await query("kids", "kids_shown")).map((row) => [row.name, row.money_in - row.money_spent]), [["Maya", 10200], ["Theo", 200]]);
});

test("Budget's month: the same statements for 3 transactions as for 403, every one this month counted", async (context) => {
  const { gate, ctx, add, query, counted } = await homeWith(context, "budget-totals", "budget");
  const food = await gate.create(ctx, "budget_categories", { name: "Food", kind: "Needs", monthly_limit: 100000 });
  const first = `${day(0).slice(0, 8)}01`;
  await add("transactions", 3, (index) => ({ on: first, description: `Shop ${index}`, category: food.id, direction: "Out", amount: "1.00" }));
  await query("month", "budget_categories_shown");
  const few = await counted("month", "budget_categories_shown");
  await add("transactions", 250, (index) => ({ on: first, description: `More ${index}`, category: food.id, direction: "Out", amount: "1.00" }));
  await add("transactions", 150, (index) => ({ on: "2020-01-01", description: `Old ${index}`, category: food.id, direction: "Out", amount: "9.99" }));
  assert.equal(await counted("month", "budget_categories_shown"), few, "400 more transactions send no more statements");
  assert.deepEqual((await query("month", "budget_categories_shown")).map((row) => [row.name, row.spent]), [["Food", 25300]], "253 this month, none from 2020");
});

test("Habits' week: the same statements for a few ticks as for a long history, this week's counted", async (context) => {
  const { gate, ctx, add, query, counted } = await homeWith(context, "habits-totals", "habits");
  const walk = await gate.create(ctx, "habits", { name: "Walk", per_week: 5, active: true });
  await add("habit_checks", 1, () => ({ habit: walk.id, day: day(0) }));
  await query("today", "habits_shown");
  const few = await counted("today", "habits_shown");
  await add("habit_checks", 300, (index) => ({ habit: walk.id, day: day(-8 - index) }));
  assert.equal(await counted("today", "habits_shown"), few, "300 older ticks send no more statements");
  // The older ticks are 8 days back and more, before this week's Monday.
  assert.deepEqual((await query("today", "habits_shown")).map((row) => [row.name, row.done_today, row.this_week]), [["Walk", true, 1]]);
});
