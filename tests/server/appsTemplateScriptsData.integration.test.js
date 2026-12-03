import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// The templates' own scripts cost what their work costs, never a record read per row they look at: each is counted at a
// few records and at as many as a home really keeps, and its statements on the record store are the same.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");

const RECORDS = /any_records/u;

/** A home whose person (a member, as a home's owner always is) installed `key`'s app and published it. */
async function installed(context, key) {
  const home = await appsHome(context, { slug: `tpl-data-${key}`.slice(0, 30) });
  await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const { app, errors } = await home.apps.installTemplate(ctx, key);
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const tables = await home.apps.registry.loadTables(home.options);
  /** A field's id, as an import keys its rows. */
  const id = (table, field) => tables.find((entry) => entry.key === table).fields.find((entry) => entry.key === field).id;
  const appId = (await home.apps.apps.find(app.slug, home.options)).id;
  return { home, ctx, app, appId, id };
}

test("the Habit tracker's Today reads the same record statements for 2 habits as for 80 with 8 days done each", async (context) => {
  const { home, ctx, app, id } = await installed(context, "habits");
  const { gate, runtime } = home.apps;
  const daysAgo = (days) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const habits = (from, to) => gate.importRecords(ctx, "habits", Array.from({ length: to - from }, (_, index) => ({
    [id("habits", "name")]: `Habit ${String(from + index).padStart(3, "0")}`, [id("habits", "active")]: "yes", [id("habits", "per_week")]: "5"
  })));
  // Each habit's days done, the last `days` days, today among them.
  const checks = (from, to, days) => gate.importRecords(ctx, "habit_checks", Array.from({ length: (to - from) * days }, (_, index) => ({
    [id("habit_checks", "habit")]: `Habit ${String(from + Math.floor(index / days)).padStart(3, "0")}`, [id("habit_checks", "day")]: daysAgo(index % days)
  })));
  const today = () => runtime.query(ctx, { slug: app.slug, screen: "today", query: "habits_shown" });

  await habits(0, 2);
  await checks(0, 2, 2);
  await today();
  const few = await queriesDuring(home.knex, today, { matching: RECORDS });
  await habits(2, 80);
  // An import takes at most 500 rows.
  await checks(2, 41, 8);
  await checks(41, 80, 8);
  const rows = (await today()).records;
  assert.equal(rows.length, 80);
  assert.deepEqual([rows[79].name, rows[79].done_today], ["Habit 079", true]);
  assert.equal(await queriesDuring(home.knex, today, { matching: RECORDS }), few);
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
