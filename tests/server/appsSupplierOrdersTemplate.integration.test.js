import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { asOwner, day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Suppliers and orders, remade on the ready-made pieces: an app made from the old template takes the new version with
// Has updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("supplierOrdersTemplateBefore.json");

test("an app on the old Suppliers and orders takes the new template and keeps every record where it belongs", async (context) => {
  // Today stands still while the test runs: the records' dates and the screens' "today" are the same day.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "supplier_orders", slug: "supplier-orders-update", before: BEFORE });
  const { gate } = home.apps;
  const beans = await gate.create(ctx, "organisations", { name: "Beans Co" });
  await gate.create(ctx, "supplier_orders", { number: "PO-1", supplier: beans.id, ordered_on: day(-5), expected: day(3), status: "Ordered" });
  await gate.create(ctx, "supplier_orders", { number: "PO-2", supplier: beans.id, ordered_on: day(-1), expected: day(30), status: "Draft" });
  const before = await records(["supplier_orders"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["supplier_orders"]), before, "every record exactly as it was");
  assert.deepEqual(await shown("orders", "supplier_orders_shown", "number"), ["PO-2", "PO-1"]);
  assert.deepEqual(await shown("orders", "supplier_orders_shown_2", "number"), ["PO-1"]);
});

// Its orders' search box finds what its label says (quality pass, 3 Dec 2026): a search looks in the list's title, so
// the title is the order's number (a text field), never the supplier, a link, whose search compared the link's id and
// found nothing.
test("Suppliers and orders' search box finds an order by its number", async (context) => {
  const home = await appsHome(context, { slug: "supplier-orders-search" });
  const ctx = await asOwner(home);
  const { apps: capability, options } = home;
  const { app, errors } = await capability.installTemplate(ctx, "supplier_orders");
  assert.deepEqual(errors, []);
  await capability.apps.publish(ctx.actor, app.slug, { canManage: true }, options);
  const acme = await capability.gate.create(ctx, "organisations", { name: "Acme Supplies" });
  await capability.gate.create(ctx, "supplier_orders", { number: "PO-7", supplier: acme.id, ordered_on: "2026-11-01" });
  await capability.gate.create(ctx, "supplier_orders", { number: "PO-8", supplier: acme.id, ordered_on: "2026-11-02" });
  const label = (await capability.apps.get(app.slug, {}, options)).definition.screens.orders.content.find((part) => part.search)?.search;
  assert.equal(label, "Find an order");
  const searched = async (text) => (await capability.runtime.query(ctx, { slug: app.slug, screen: "orders", query: "supplier_orders_shown", state: { supplier_orders_search: text } })).records.map((row) => row.number);
  assert.deepEqual(await searched("po-8"), ["PO-8"]);
  assert.deepEqual(await searched("PO"), ["PO-8", "PO-7"]);
});
