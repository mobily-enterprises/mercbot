import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Suppliers and orders, remade on the ready-made pieces: an app made from the old template takes the new version with
// Has updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("supplierOrdersTemplateBefore.json");

test("an app on the old Suppliers and orders takes the new template and keeps every record where it belongs", async (context) => {
  // Today stands still while the test runs: the records' dates and the screens' "today" are the same day.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "supplier_orders", slug: "supplier-orders-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const beans = await gate.create(ctx, "organisations", { name: "Beans Co" });
  await gate.create(ctx, "supplier_orders", { number: "PO-1", supplier: beans.id, ordered_on: day(-5), expected: day(3), status: "Ordered" });
  await gate.create(ctx, "supplier_orders", { number: "PO-2", supplier: beans.id, ordered_on: day(-1), expected: day(30), status: "Draft" });
  const read = async () => Object.fromEntries(await Promise.all(["supplier_orders"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("orders", "supplier_orders_shown", "number"), ["PO-2", "PO-1"]);
  assert.deepEqual(await shown("orders", "supplier_orders_shown_2", "number"), ["PO-1"]);
});

// Its orders' search box finds what its label says (quality pass, 3 Dec 2026): a search looks in the list's title, so
// the title is the order's number (a text field), never the supplier, a link, whose search compared the link's id and
// found nothing.
test("Suppliers and orders' search box finds an order by its number", async (context) => {
  const { apps: home, ctx: ctxOf, knex, userId, workspaceId, options } = await appsHome(context, { slug: "supplier-orders-search" });
  await knex("workspace_memberships").insert({ workspace_id: workspaceId, user_id: userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = ctxOf({ type: "person", id: String(userId), name: "Pat" });
  const { app, errors } = await home.installTemplate(ctx, "supplier_orders");
  assert.deepEqual(errors, []);
  await home.apps.publish(ctx.actor, app.slug, { canManage: true }, options);
  const acme = await home.gate.create(ctx, "organisations", { name: "Acme Supplies" });
  await home.gate.create(ctx, "supplier_orders", { number: "PO-7", supplier: acme.id, ordered_on: "2026-11-01" });
  await home.gate.create(ctx, "supplier_orders", { number: "PO-8", supplier: acme.id, ordered_on: "2026-11-02" });
  const label = (await home.apps.get(app.slug, {}, options)).definition.screens.orders.content.find((part) => part.search)?.search;
  assert.equal(label, "Find an order");
  const searched = async (text) => (await home.runtime.query(ctx, { slug: app.slug, screen: "orders", query: "supplier_orders_shown", state: { supplier_orders_search: text } })).records.map((row) => row.number);
  assert.deepEqual(await searched("po-8"), ["PO-8"]);
  assert.deepEqual(await searched("PO"), ["PO-8", "PO-7"]);
});
