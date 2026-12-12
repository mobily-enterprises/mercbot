import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { asOwner } from "../support/templateTests.mjs";

// Suppliers and orders: an order's total is its lines' quantities times their unit costs, however the lines are written;
// a supplier's page saves its details and lists its own orders; Arriving shows the orders still to come.

/**
 * `key` installed afresh in a home of its own and published by its owner (Pat), on 8 June 2026 at noon, which stands
 * still while the test runs: their gate ctx, the gate and the app's screens' reads.
 */
async function installed(context, slug, key) {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-06-08T12:00:00.000Z") });
  const home = await appsHome(context, { slug });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, key);
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const read = (screen, query, params = {}) => home.apps.runtime.query(ctx, { slug: app.slug, screen, query, params });
  return { home, ctx, app, gate: home.apps.gate, read };
}

test("An order's total adds up its lines' quantities times their unit costs, and follows a changed quantity", async (context) => {
  const { gate, ctx, read } = await installed(context, "supplier-order-total", "supplier_orders");
  const beans = await gate.create(ctx, "organisations", { name: "Bean Brothers" });
  const order = await gate.create(ctx, "supplier_orders", { number: "PO-1", supplier: beans.id, status: "Ordered" });
  await gate.create(ctx, "supplier_order_lines", { supplier_order: order.id, item: "Arabica", quantity: 2, unit_cost: 1500 });
  const robusta = await gate.create(ctx, "supplier_order_lines", { supplier_order: order.id, item: "Robusta", quantity: 3, unit_cost: 2100 });
  const total = async () => (await read("order", "item", { id: String(order.id) })).record.total;
  assert.equal(await total(), 9300);
  await gate.update(ctx, "supplier_order_lines", robusta.id, { quantity: 4 });
  assert.equal(await total(), 11400);
});

test("A supplier's page lists that supplier's own orders, newest first", async (context) => {
  const { gate, ctx, read } = await installed(context, "supplier-orders-list", "supplier_orders");
  const beans = await gate.create(ctx, "organisations", { name: "Bean Brothers", tags: ["supplier"] });
  const milk = await gate.create(ctx, "organisations", { name: "Milk Co", tags: ["supplier"] });
  await gate.create(ctx, "supplier_orders", { number: "PO-1", supplier: beans.id, ordered_on: "2026-06-01" });
  await gate.create(ctx, "supplier_orders", { number: "PO-2", supplier: milk.id, ordered_on: "2026-06-03" });
  await gate.create(ctx, "supplier_orders", { number: "PO-3", supplier: beans.id, ordered_on: "2026-06-05" });
  const { records } = await read("supplier", "orders", { id: String(beans.id) });
  assert.deepEqual(records.map((row) => row.number), ["PO-3", "PO-1"]);
});

test("A supplier's page saves the details changed on it", async (context) => {
  const { home, gate, ctx, app, read } = await installed(context, "supplier-save", "supplier_orders");
  const beans = await gate.create(ctx, "organisations", { name: "Bean Brothers", tags: ["supplier"] });
  const params = { id: String(beans.id) };
  await home.apps.runtime.action(ctx, { slug: app.slug, version: "live", screen: "supplier", path: "content/0/buttons/0/do", params, values: { name: "Bean Brothers Ltd", email: "orders@beans.example" } });
  const { record } = await read("supplier", "item", params);
  assert.deepEqual([record.name, record.email, record.tags], ["Bean Brothers Ltd", "orders@beans.example", ["supplier"]]);
});

test("Arriving shows the draft, ordered and part received orders, never one received or cancelled", async (context) => {
  const { gate, ctx, read } = await installed(context, "supplier-arriving", "supplier_orders");
  const beans = await gate.create(ctx, "organisations", { name: "Bean Brothers" });
  const statuses = [["PO-1", "Draft"], ["PO-2", undefined], ["PO-3", "Ordered"], ["PO-4", "Part received"], ["PO-5", "Received"], ["PO-6", "Cancelled"]];
  for (const [index, [number, status]] of statuses.entries()) {
    await gate.create(ctx, "supplier_orders", { number, supplier: beans.id, status, expected: `2026-06-1${index}` });
  }
  const { records } = await read("arriving", "supplier_orders_shown");
  assert.deepEqual(records.map((row) => [row.number, row.status]), [["PO-1", "Draft"], ["PO-2", null], ["PO-3", "Ordered"], ["PO-4", "Part received"]]);
});
