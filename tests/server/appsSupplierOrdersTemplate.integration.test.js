import assert from "node:assert/strict";
import test from "node:test";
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
