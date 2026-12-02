import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Invoices becomes Quotes and invoices, with Quotes merged in: an app made from the old template (tables of invoices and
// what's unpaid, a board) takes the new version with Has updates and keeps every invoice and line exactly as they were,
// each in its place: what's sent and unpaid by due date, late ones flagged, drafts apart, every invoice under All; and
// it gains quotes, an accepted one becoming its invoice with its lines.
const { TEMPLATES } = __testables;
const BEFORE = JSON.parse(await readFile(new URL("../support/invoicesTemplateBefore.json", import.meta.url), "utf8"));

test("an app on the old Invoices takes Quotes and invoices, keeps its invoices, and turns an accepted quote into one", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "invoices-update", knex, records: await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } } });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const index = TEMPLATES.findIndex((template) => template.key === "invoices");
  const now = TEMPLATES[index];
  TEMPLATES[index] = BEFORE;
  cleanup.after(() => { TEMPLATES[index] = now; });
  const { app } = await home.apps.installTemplate(ctx, "invoices");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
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
  TEMPLATES[index] = now;

  const result = await home.apps.takeTemplateUpdate(app.slug, ctx.actor, home.options);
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
// 46 lines: one with that many becomes an invoice with every line, and a longer one is refused before anything is made,
// never left half invoiced.
test("an accepted quote's invoice has every one of its 46 lines, and a longer quote makes no invoice", async (context) => {
  const home = await appsHome(context, { slug: "invoices-long-quote" });
  await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const { app } = await home.apps.installTemplate(ctx, "invoices");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate, runtime } = home.apps;
  const quote = await gate.create(ctx, "quotes", { number: "Q-0500", title: "Shelving", issued: "2026-06-01", status: "Accepted" });
  const line = (index) => gate.create(ctx, "quote_lines", { quote: quote.id, item: `Shelf ${index}`, quantity: 1, unit_price: 100 });
  for (let index = 1; index <= 46; index += 1) await line(index);
  const appId = (await home.apps.apps.find(app.slug, home.options)).id;
  const invoiceIt = () => home.apps.scripts.runNamed("action", appId, "invoice_from_quote", { quote: String(quote.id) }, { kind: "button" }, null, home.options);
  const made = await invoiceIt();
  const invoice = (await runtime.query(ctx, { slug: app.slug, screen: "invoice", query: "invoices_record", params: { id: String(made.go.params.id) } })).record;
  assert.equal(invoice.total, 4600);
  await line(47);
  assert.deepEqual(await invoiceIt(), { notify: "This quote has more than 46 lines, too many to make its invoice at once. Make the invoice by hand." });
  assert.equal((await gate.read(ctx, "invoices")).records.length, 1, "no second invoice");
});
