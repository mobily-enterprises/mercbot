import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { asOwner, day, holdToday, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Invoices becomes Quotes and invoices, with Quotes merged in: an app made from the old template (tables of invoices and
// what's unpaid, a board) takes the new version with Has updates and keeps every invoice and line exactly as they were,
// each in its place: what's sent and unpaid by due date, late ones flagged, drafts apart, every invoice under All; and
// it gains quotes, an accepted one becoming its invoice with its lines.
const BEFORE = await templateBefore("invoicesTemplateBefore.json");
// Quotes and invoices as it was before a quote kept its invoice (2026-12-02).
const QUOTES_BEFORE = await templateBefore("invoicesQuotesTemplateBefore.json");

/** A new home whose person (a member, as a home's owner always is) installed Quotes and invoices and published it. */
async function invoicesApp(context, slug) {
  const home = await appsHome(context, { slug });
  const ctx = await asOwner(home);
  const { app } = await home.apps.installTemplate(ctx, "invoices");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  return { home, ctx, app };
}

/** The app's Make the invoice button pressed on `quote`: its script's answer. */
async function invoiceFromQuote(home, app, quote) {
  const appId = (await home.apps.apps.find(app.slug, home.options)).id;
  return home.apps.scripts.runNamed("action", appId, "invoice_from_quote", { quote: String(quote.id) }, { kind: "button" }, null, home.options);
}

test("an app on the old Invoices takes Quotes and invoices, keeps its invoices, and turns an accepted quote into one", async (context) => {
  const { home, ctx, app, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "invoices", slug: "invoices-update", before: BEFORE });
  const { gate } = home.apps;
  const cafe = await gate.create(ctx, "organisations", { name: "Harbour Café" });
  const late = await gate.create(ctx, "invoices", { number: "INV-2001", customer: cafe.id, issued: day(-40), due: day(-10), status: "Sent" });
  await gate.create(ctx, "invoice_lines", { invoice: late.id, item: "Logo", quantity: 1, unit_price: 50000 });
  await gate.create(ctx, "invoices", { number: "INV-2002", customer: cafe.id, issued: day(-5), due: day(25), status: "Sent" });
  await gate.create(ctx, "invoices", { number: "INV-2003", customer: cafe.id, issued: day(-1), due: day(29), status: "Draft" });
  await gate.create(ctx, "invoices", { number: "INV-2000", customer: cafe.id, issued: day(-90), due: day(-60), status: "Paid", paid_on: day(-61) });
  const before = await records(["invoices", "invoice_lines"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["invoices", "invoice_lines"]), before, "every invoice and line exactly as it was");
  assert.deepEqual(await shown("invoices", "invoices_shown", "number"), ["INV-2001", "INV-2002"]);
  assert.deepEqual(await shown("invoices", "invoices_shown_3", "number"), ["INV-2003"]);
  assert.deepEqual(await shown("invoices", "invoices_shown_2", "number"), ["INV-2003", "INV-2002", "INV-2001", "INV-2000"]);
  const page = (await home.apps.runtime.query(ctx, { slug: app.slug, screen: "invoice", query: "item", params: { id: String(late.id) } })).record;
  assert.deepEqual([page.number, page.status, page.overdue, page.total], ["INV-2001", "Sent", true, 50000]);
  // Quotes, new to the app: an accepted one becomes a draft invoice with its lines and the next number.
  const quote = await gate.create(ctx, "quotes", { number: "Q-0400", title: "Menu boards", customer: cafe.id, issued: day(-3), status: "Accepted" });
  await gate.create(ctx, "quote_lines", { quote: quote.id, item: "Board", quantity: 3, unit_price: 12000 });
  const made = await invoiceFromQuote(home, app, quote);
  assert.equal(made.go.screen, "invoice");
  const invoice = await gate.get(ctx, "invoices", made.go.params.id);
  const named = (await home.apps.runtime.query(ctx, { slug: app.slug, screen: "invoice", query: "item", params: { id: String(made.go.params.id) } })).record;
  assert.deepEqual([named.number, named.status, named.total], ["INV-2004", "Draft", 36000], JSON.stringify(invoice).slice(0, 80));
  // Issued today, due 30 days on.
  assert.deepEqual([named.issued, named.due], [day(0), day(30)]);
});

// A button's run makes at most 50 record calls (scriptChecks.js LIMITS.run), so an accepted quote's invoice takes up to
// 45 lines (reading the quote, its lines and the invoices, making the invoice and linking the quote to it take the other
// five): one with that many becomes an invoice with every line, and a longer one is refused before anything is made,
// never left half invoiced.
test("an accepted quote's invoice has every one of its 45 lines, and a longer quote makes no invoice", async (context) => {
  const { home, ctx, app } = await invoicesApp(context, "invoices-long-quote");
  const { gate, runtime } = home.apps;
  const quoteOf = async (number, lines) => {
    const quote = await gate.create(ctx, "quotes", { number, title: "Shelving", issued: "2026-06-01", status: "Accepted" });
    // Made together, each with a single create's checks (the gate's createMany): what's proved is the button's run.
    await gate.createMany(ctx, "quote_lines", Array.from({ length: lines }, (_, index) => ({ quote: quote.id, item: `Shelf ${index + 1}`, quantity: 1, unit_price: 100 })));
    return quote;
  };
  const invoiceIt = (quote) => invoiceFromQuote(home, app, quote);
  const made = await invoiceIt(await quoteOf("Q-0500", 45));
  const invoice = (await runtime.query(ctx, { slug: app.slug, screen: "invoice", query: "item", params: { id: String(made.go.params.id) } })).record;
  assert.equal(invoice.total, 4500);
  assert.deepEqual(await invoiceIt(await quoteOf("Q-0501", 46)), { notify: "This quote has more than 45 lines, too many to make its invoice at once. Make the invoice by hand." });
  assert.equal((await gate.read(ctx, "invoices")).records.length, 1, "no second invoice");
});

// A quote is invoiced once: making its invoice links the quote to it, and pressing Make the invoice again (a second tab,
// a page left open) makes no second one, saying which invoice it has.
test("an accepted quote already invoiced makes no second invoice, and says which it has", async (context) => {
  const { home, ctx, app } = await invoicesApp(context, "invoices-once");
  const { gate, runtime } = home.apps;
  const quote = await gate.create(ctx, "quotes", { number: "Q-0600", title: "Signs", issued: "2026-06-01", status: "Accepted" });
  await gate.create(ctx, "quote_lines", { quote: quote.id, item: "Sign", quantity: 2, unit_price: 5000 });
  const invoiceIt = () => invoiceFromQuote(home, app, quote);
  const made = await invoiceIt();
  const page = (await runtime.query(ctx, { slug: app.slug, screen: "quote", query: "item", params: { id: String(quote.id) } })).record;
  assert.deepEqual([page.invoice.id, page.invoice.label], [made.go.params.id, "INV-1001"]);
  assert.deepEqual(await invoiceIt(), { notify: "This quote is already invoiced, as INV-1001." });
  assert.equal((await gate.read(ctx, "invoices")).records.length, 1, "no second invoice");
});

// Existing homes take the quote's invoice link with the update, every quote's empty (none is guessed from an invoice's
// notes); a quote accepted before it is invoiced once from then on.
test("an app on Quotes and invoices before quotes kept their invoice takes the link, empty, and invoices a quote once", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "invoices", slug: "invoices-link", before: QUOTES_BEFORE });
  const { gate, runtime } = home.apps;
  const quote = await gate.create(ctx, "quotes", { number: "Q-0700", title: "Menu", issued: "2026-06-01", status: "Accepted" });
  await gate.create(ctx, "quote_lines", { quote: quote.id, item: "Menu", quantity: 1, unit_price: 9000 });

  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  const quotePage = async () => (await runtime.query(ctx, { slug: app.slug, screen: "quote", query: "item", params: { id: String(quote.id) } })).record;
  assert.equal((await quotePage()).invoice, null);
  const invoiceIt = () => invoiceFromQuote(home, app, quote);
  const made = await invoiceIt();
  assert.equal((await quotePage()).invoice.id, made.go.params.id);
  assert.deepEqual(await invoiceIt(), { notify: "This quote is already invoiced, as INV-1001." });
});

// The next number follows the highest among the newest hundred invoices by issue date (the store can't take the highest
// of a number inside a text): an invoice numbered higher but issued before those hundred is past that page, so the number
// made can be one already used. The unique number refuses it before anything is made, and the script says which number
// is taken and to make the invoice by hand: no second invoice of that number, no lines, and the quote still not invoiced.
test("an invoice number already used before the newest hundred makes no invoice, and says to make it by hand", async (context) => {
  const { home, ctx, app } = await invoicesApp(context, "invoices-clash");
  const { gate, runtime, registry } = home.apps;
  const tables = await registry.loadTables(home.options);
  const id = (table, field) => tables.find((entry) => entry.key === table).fields.find((entry) => entry.key === field).id;
  const invoice = (number, issued) => ({ [id("invoices", "number")]: number, [id("invoices", "issued")]: issued, [id("invoices", "due")]: issued, [id("invoices", "status")]: "Paid" });
  // INV-2100 issued first, then INV-2000 to INV-2099 a day apart: the newest hundred's highest is INV-2099.
  const later = Array.from({ length: 100 }, (_, index) => invoice(`INV-${2000 + index}`, new Date(Date.UTC(2026, 0, 1) + index * 86400000).toISOString().slice(0, 10)));
  await gate.importRecords(ctx, "invoices", [invoice("INV-2100", "2025-01-01"), ...later]);
  const quote = await gate.create(ctx, "quotes", { number: "Q-0800", title: "Signs", issued: "2026-06-01", status: "Accepted" });
  await gate.create(ctx, "quote_lines", { quote: quote.id, item: "Sign", quantity: 1, unit_price: 5000 });

  const pressed = await runtime.action(ctx, { slug: app.slug, version: "live", screen: "quote", path: "content/7/do", params: { id: String(quote.id) } });
  assert.deepEqual(pressed.effects, [{ notify: "INV-2100 is another invoice's number already, so this quote's invoice wasn't made. Make it by hand, with a number no invoice has." }]);
  assert.equal((await gate.read(ctx, "invoices", { where: null })).total, 101, "no invoice made");
  assert.equal((await gate.read(ctx, "invoice_lines", { where: null })).total, 0, "no line made");
  assert.equal((await gate.get(ctx, "quotes", quote.id))[id("quotes", "invoice")], null, "the quote isn't invoiced");
});

test("Summary shows what each customer owes, what was invoiced each month and the quotes by status", async (context) => {
  holdToday(context);
  const { home, ctx, app } = await invoicesApp(context, "invoices-summary");
  const { gate, runtime } = home.apps;
  const cafe = await gate.create(ctx, "organisations", { name: "Greenleaf Café" });
  const dental = await gate.create(ctx, "organisations", { name: "Harbour Dental" });
  const invoice = async (number, customer, issued, status, amount) => {
    const made = await gate.create(ctx, "invoices", { number, customer: customer.id, issued, due: issued, status });
    await gate.create(ctx, "invoice_lines", { invoice: made.id, item: "Work", quantity: 1, unit_price: amount });
  };
  await invoice("INV-3001", cafe, day(-40), "Sent", 1000);
  await invoice("INV-3002", cafe, day(-5), "Sent", 2500);
  await invoice("INV-3003", dental, day(-5), "Sent", 4000);
  await invoice("INV-3004", cafe, day(-40), "Paid", 700);
  await invoice("INV-3005", dental, day(-5), "Cancelled", 900);
  await invoice("INV-3006", dental, day(-400), "Paid", 800);
  for (const [number, status] of [["Q-0901", "Sent"], ["Q-0902", "Sent"], ["Q-0903", "Accepted"]]) await gate.create(ctx, "quotes", { number, title: "Signs", status });
  const query = (name) => runtime.query(ctx, { slug: app.slug, screen: "summary", query: name });
  const byKey = (rows) => rows.sort(([a], [b]) => String(a).localeCompare(String(b)));

  const owed = await query("owed");
  assert.deepEqual([byKey(owed.totals.map((group) => [group.label, group.total])), owed.grandTotal.total], [[["Greenleaf Café", 3500], ["Harbour Dental", 4000]], 7500], JSON.stringify(owed));
  const month = (days) => `${day(days).slice(0, 7)}-01`;
  const months = new Map();
  for (const [days, amount] of [[-40, 1000], [-5, 2500], [-5, 4000], [-40, 700]]) months.set(month(days), (months.get(month(days)) ?? 0) + amount);
  assert.deepEqual(byKey((await query("byMonth")).totals.map((group) => [group.key, group.total])), byKey([...months]));
  assert.deepEqual(byKey((await query("quotesByStatus")).totals.map((group) => [group.key, group.count])), [["Accepted", 1], ["Sent", 2]]);
});
