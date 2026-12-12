import assert from "node:assert/strict";
import test, { after, before, describe, mock } from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { asOwner } from "../support/templateTests.mjs";

// The templates' own scripts cost what their work costs, never a record read per row they look at: each is counted at a
// few records and at as many as a home really keeps, and its statements on the record store are the same.

const RECORDS = /any_records/u;

/** A home whose person (a member, as a home's owner always is) installed `key`'s app and published it. */
async function installed(context, key) {
  const home = await appsHome(context, { slug: `tpl-data-${key}`.slice(0, 30) });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, key);
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const tables = await home.apps.registry.loadTables(home.options);
  /** A field's id, as an import keys its rows. */
  const id = (table, field) => tables.find((entry) => entry.key === table).fields.find((entry) => entry.key === field).id;
  const appId = (await home.apps.apps.find(app.slug, home.options)).id;
  return { home, ctx, app, appId, id };
}

// The habits and their days done, written in the suite's hooks (each import takes at most 500 rows, every tick saved
// through the tracker's own rule), so the test's own time is Today's reads and their count.
describe("the Habit tracker's Today", () => {
  const cleanup = cleanupStack({ after });
  let home, ctx, app, id, few;
  const daysAgo = (days) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const habits = (from, to) => home.apps.gate.importRecords(ctx, "habits", Array.from({ length: to - from }, (_, index) => ({
    [id("habits", "name")]: `Habit ${String(from + index).padStart(3, "0")}`, [id("habits", "active")]: "yes", [id("habits", "per_week")]: "5"
  })));
  // Each habit's days done, the last `days` days, today among them.
  const checks = (from, to, days) => home.apps.gate.importRecords(ctx, "habit_checks", Array.from({ length: (to - from) * days }, (_, index) => ({
    [id("habit_checks", "habit")]: `Habit ${String(from + Math.floor(index / days)).padStart(3, "0")}`, [id("habit_checks", "day")]: daysAgo(index % days)
  })));
  const today = () => home.apps.runtime.query(ctx, { slug: app.slug, screen: "today", query: "habits_shown" });

  // Today stands still while the suite runs: the days done and Today's done today are the same day.
  before(async () => {
    mock.timers.enable({ apis: ["Date"], now: Date.parse(`${new Date().toISOString().slice(0, 10)}T12:00:00.000Z`) });
    cleanup.after(() => mock.timers.reset());
    ({ home, ctx, app, id } = await installed(cleanup, "habits"));
    // 2 habits with 2 days done each, and what Today's read of them costs.
    await habits(0, 2);
    await checks(0, 2, 2);
    await today();
    few = await queriesDuring(home.knex, today, { matching: RECORDS });
  });
  // 78 more, with 8 days done each.
  before(async () => {
    await habits(2, 80);
    await checks(2, 41, 8);
  });
  before(async () => {
    await checks(41, 80, 8);
  });

  test("reads the same record statements for 2 habits as for 80 with 8 days done each", async () => {
    const rows = (await today()).records;
    assert.equal(rows.length, 80);
    assert.deepEqual([rows[79].name, rows[79].done_today], ["Habit 079", true]);
    assert.equal(await queriesDuring(home.knex, today, { matching: RECORDS }), few);
  });
});

test("an accepted quote's invoice reads the same record statements with 3 invoices as with 150, and takes the next number", async (context) => {
  const { home, ctx, appId, id } = await installed(context, "invoices");
  const { gate } = home.apps;
  const invoices = (from, to) => gate.importRecords(ctx, "invoices", Array.from({ length: to - from }, (_, index) => {
    const issued = new Date(Date.UTC(2026, 0, 1) + (from + index) * 86400000).toISOString().slice(0, 10);
    return { [id("invoices", "number")]: `INV-${2000 + from + index}`, [id("invoices", "issued")]: issued, [id("invoices", "due")]: issued, [id("invoices", "status")]: "Paid" };
  }));
  // A quote is invoiced once, so each count invoices a quote of its own, with the same lines.
  const quotes = [];
  for (const number of ["Q-0400", "Q-0401"]) {
    const quote = await gate.create(ctx, "quotes", { number, title: "Menu boards", issued: "2026-06-01", status: "Accepted" });
    await gate.create(ctx, "quote_lines", { quote: quote.id, item: "Board", quantity: 3, unit_price: 12000 });
    await gate.create(ctx, "quote_lines", { quote: quote.id, item: "Fitting", quantity: 1, unit_price: 5000 });
    quotes.push(quote);
  }
  let made = null;
  const invoiceIt = async () => {
    made = await home.apps.scripts.runNamed("action", appId, "invoice_from_quote", { quote: String(quotes.shift().id) }, { kind: "button" }, null, home.options);
  };

  await invoices(0, 3);
  const few = await queriesDuring(home.knex, invoiceIt, { matching: RECORDS });
  assert.equal((await gate.get(ctx, "invoices", made.go.params.id))[id("invoices", "number")], "INV-2003");
  await invoices(4, 151);
  const many = await queriesDuring(home.knex, invoiceIt, { matching: RECORDS });
  assert.equal((await gate.get(ctx, "invoices", made.go.params.id))[id("invoices", "number")], "INV-2151");
  assert.equal(many, few);
});
