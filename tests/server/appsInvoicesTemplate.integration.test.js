import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Invoices becomes Quotes and invoices, with Quotes merged in: an app made from the old template (tables of invoices and
// what's unpaid, a board) takes the new version with Has updates and keeps every invoice and line exactly as they were,
// each in its place: what's sent and unpaid by due date, late ones flagged, drafts apart, every invoice under All; and
// it gains quotes, an accepted one becoming its invoice with its lines.
const BEFORE = await templateBefore("invoicesTemplateBefore.json");
// Quotes and invoices as it was before a quote kept its invoice (2026-12-02).
const QUOTES_BEFORE = await templateBefore("invoicesQuotesTemplateBefore.json");

test("an app on the old Invoices takes Quotes and invoices, keeps its invoices, and turns an accepted quote into one", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "invoices", slug: "invoices-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const cafe = await gate.create(ctx, "organisations", { name: "Harbour Café" });
  const late = await gate.create(ctx, "invoices", { number: "INV-2001", customer: cafe.id, issued: day(-40), due: day(-10), status: "Sent" });
  await gate.create(ctx, "invoice_lines", { invoice: late.id, item: "Logo", quantity: 1, unit_price: 50000 });
  await gate.create(ctx, "invoices", { number: "INV-2002", customer: cafe.id, issued: day(-5), due: day(25), status: "Sent" });
  await gate.create(ctx, "invoices", { number: "INV-2003", customer: cafe.id, issued: day(-1), due: day(29), status: "Draft" });
  await gate.create(ctx, "invoices", { number: "INV-2000", customer: cafe.id, issued: day(-90), due: day(-60), status: "Paid", paid_on: day(-61) });
  const read = async () => ({ invoices: (await gate.read(ctx, "invoices")).records, lines: (await gate.read(ctx, "invoice_lines")).records });
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every invoice and line exactly as it was");
  const shown = async (screen, query, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query, params })).records.map((row) => row.number);
  assert.deepEqual(await shown("invoices", "invoices_shown"), ["INV-2001", "INV-2002"]);
  assert.deepEqual(await shown("invoices", "invoices_shown_2"), ["INV-2003"]);
  assert.deepEqual(await shown("all", "invoices_shown"), ["INV-2003", "INV-2002", "INV-2001", "INV-2000"]);
  const page = (await home.apps.runtime.query(ctx, { slug: app.slug, screen: "invoice", query: "invoices_record", params: { id: String(late.id) } })).record;
  assert.deepEqual([page.number, page.status, page.overdue, page.total], ["INV-2001", "Sent", true, 50000]);
  // Quotes, new to the app: an accepted one becomes a draft invoice with its lines and the next number.
  const quote = await gate.create(ctx, "quotes", { number: "Q-0400", title: "Menu boards", customer: cafe.id, issued: day(-3), status: "Accepted" });
  await gate.create(ctx, "quote_lines", { quote: quote.id, item: "Board", quantity: 3, unit_price: 12000 });
  const appId = (await home.apps.apps.find(app.slug, home.options)).id;
  const made = await home.apps.scripts.runNamed("action", appId, "invoice_from_quote", { quote: String(quote.id) }, { kind: "button" }, null, home.options);
  assert.equal(made.go.screen, "invoice");
  const invoice = await gate.get(ctx, "invoices", made.go.params.id);
  const named = (await home.apps.runtime.query(ctx, { slug: app.slug, screen: "invoice", query: "invoices_record", params: { id: String(made.go.params.id) } })).record;
  assert.deepEqual([named.number, named.status, named.total], ["INV-2004", "Draft", 36000], JSON.stringify(invoice).slice(0, 80));
});

// A button's run makes at most 50 record calls (scriptChecks.js LIMITS.run), so an accepted quote's invoice takes up to
// 45 lines (reading the quote, its lines and the invoices, making the invoice and linking the quote to it take the other
// five): one with that many becomes an invoice with every line, and a longer one is refused before anything is made,
// never left half invoiced.
test("an accepted quote's invoice has every one of its 45 lines, and a longer quote makes no invoice", async (context) => {
  const home = await appsHome(context, { slug: "invoices-long-quote" });
  await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const { app } = await home.apps.installTemplate(ctx, "invoices");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate, runtime } = home.apps;
  const quoteOf = async (number, lines) => {
    const quote = await gate.create(ctx, "quotes", { number, title: "Shelving", issued: "2026-06-01", status: "Accepted" });
    for (let index = 1; index <= lines; index += 1) await gate.create(ctx, "quote_lines", { quote: quote.id, item: `Shelf ${index}`, quantity: 1, unit_price: 100 });
    return quote;
  };
  const appId = (await home.apps.apps.find(app.slug, home.options)).id;
  const invoiceIt = (quote) => home.apps.scripts.runNamed("action", appId, "invoice_from_quote", { quote: String(quote.id) }, { kind: "button" }, null, home.options);
  const made = await invoiceIt(await quoteOf("Q-0500", 45));
  const invoice = (await runtime.query(ctx, { slug: app.slug, screen: "invoice", query: "invoices_record", params: { id: String(made.go.params.id) } })).record;
  assert.equal(invoice.total, 4500);
  assert.deepEqual(await invoiceIt(await quoteOf("Q-0501", 46)), { notify: "This quote has more than 45 lines, too many to make its invoice at once. Make the invoice by hand." });
  assert.equal((await gate.read(ctx, "invoices")).records.length, 1, "no second invoice");
});

// A quote is invoiced once: making its invoice links the quote to it, and pressing Make the invoice again (a second tab,
// a page left open) makes no second one, saying which invoice it has.
test("an accepted quote already invoiced makes no second invoice, and says which it has", async (context) => {
  const home = await appsHome(context, { slug: "invoices-once" });
  await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const { app } = await home.apps.installTemplate(ctx, "invoices");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate, runtime } = home.apps;
  const quote = await gate.create(ctx, "quotes", { number: "Q-0600", title: "Signs", issued: "2026-06-01", status: "Accepted" });
  await gate.create(ctx, "quote_lines", { quote: quote.id, item: "Sign", quantity: 2, unit_price: 5000 });
  const appId = (await home.apps.apps.find(app.slug, home.options)).id;
  const invoiceIt = () => home.apps.scripts.runNamed("action", appId, "invoice_from_quote", { quote: String(quote.id) }, { kind: "button" }, null, home.options);
  const made = await invoiceIt();
  const page = (await runtime.query(ctx, { slug: app.slug, screen: "quote", query: "quotes_record", params: { id: String(quote.id) } })).record;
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
  const quotePage = async () => (await runtime.query(ctx, { slug: app.slug, screen: "quote", query: "quotes_record", params: { id: String(quote.id) } })).record;
  assert.equal((await quotePage()).invoice, null);
  const appId = (await home.apps.apps.find(app.slug, home.options)).id;
  const invoiceIt = () => home.apps.scripts.runNamed("action", appId, "invoice_from_quote", { quote: String(quote.id) }, { kind: "button" }, null, home.options);
  const made = await invoiceIt();
  assert.equal((await quotePage()).invoice.id, made.go.params.id);
  assert.deepEqual(await invoiceIt(), { notify: "This quote is already invoiced, as INV-1001." });
});
