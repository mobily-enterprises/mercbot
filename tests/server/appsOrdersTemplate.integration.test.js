import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Customer orders, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("ordersTemplateBefore.json");

test("an app on the old Customer orders takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "orders", slug: "orders-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const jo = await gate.create(ctx, "contacts", { name: "Jo" });
  const tea = await gate.create(ctx, "products", { name: "Tea", price: 500, active: true });
  const paid = await gate.create(ctx, "orders", { number: "1001", customer: jo.id, ordered_on: day(-3), status: "Paid" });
  await gate.create(ctx, "order_lines", { order: paid.id, product: tea.id, quantity: 2, unit_price: 500, amount: 1000 });
  await gate.create(ctx, "orders", { number: "1002", customer: jo.id, ordered_on: day(-1), status: "New" });
  const read = async () => Object.fromEntries(await Promise.all(["products", "orders", "order_lines"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("orders", "orders_shown", "number"), ["1002", "1001"]);
  assert.deepEqual(await shown("orders", "orders_shown_2", "number"), ["1001"]);
  assert.deepEqual(await shown("products", "products_shown", "name"), ["Tea"]);
});
