import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, holdRegistryClock } from "../support/appsHome.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { asOwner, day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Customer orders, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("ordersTemplateBefore.json");

test("an app on the old Customer orders takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "orders", slug: "orders-update", before: BEFORE });
  const { gate } = home.apps;
  const jo = await gate.create(ctx, "contacts", { name: "Jo" });
  const tea = await gate.create(ctx, "products", { name: "Tea", price: 500, active: true });
  const paid = await gate.create(ctx, "orders", { number: "1001", customer: jo.id, ordered_on: day(-3), status: "Paid" });
  await gate.create(ctx, "order_lines", { order: paid.id, product: tea.id, quantity: 2, unit_price: 500, amount: 1000 });
  await gate.create(ctx, "orders", { number: "1002", customer: jo.id, ordered_on: day(-1), status: "New" });
  const before = await records(["products", "orders", "order_lines"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["products", "orders", "order_lines"]), before, "every record exactly as it was");
  assert.deepEqual(await shown("orders", "orders_shown", "number"), ["1002", "1001"]);
  assert.deepEqual(await shown("orders", "orders_shown_2", "number"), ["1001"]);
  assert.deepEqual(await shown("products", "products_shown", "name"), ["Tea"]);
});

// Its orders' search box finds what its label says (quality pass, 3 Dec 2026): a search looks in the list's title, so
// the title is the order's number (a text field), never the customer, a link, whose search compared the link's id and
// found nothing.
test("Customer orders' search box finds an order by its number", async (context) => {
  const home = await appsHome(context, { slug: "orders-search" });
  const { options } = home;
  const { apps, gate, runtime } = home.apps;
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, "orders");
  assert.deepEqual(errors, []);
  await apps.publish(ctx.actor, app.slug, { canManage: true }, options);
  const kim = await gate.create(ctx, "contacts", { name: "Kim Lee" });
  await gate.create(ctx, "orders", { number: "1041", customer: kim.id, ordered_on: "2026-11-01" });
  await gate.create(ctx, "orders", { number: "1042", customer: kim.id, ordered_on: "2026-11-02" });
  const label = (await apps.get(app.slug, {}, options)).definition.screens.orders.content.find((part) => part.search)?.search;
  assert.equal(label, "Find an order");
  const searched = async (text) => (await runtime.query(ctx, { slug: app.slug, screen: "orders", query: "orders_shown", state: { orders_search: text } })).records.map((row) => row.number);
  assert.deepEqual(await searched("1042"), ["1042"]);
  assert.deepEqual(await searched("104"), ["1042", "1041"]);
});

// A line's price was typed every time, though its product has one (the deep review, 12 Dec 2026): left empty, it's the
// product's price, filled by the rule that keeps the line's amount (order_lines_amount), so the amount and the order's
// total count it. One typed in stays, 0 too; with no price on either, the line is refused in words that say what to do.
test("an order line left without a price takes its product's price, and its amount and the order's total count it", async (context) => {
  // The registry's cache clock held, so a refresh of the home's tables never lands in one count and not another.
  holdRegistryClock(context);
  const home = await appsHome(context, { slug: "orders-price" });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, "orders");
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate } = home.apps;
  const tea = await gate.create(ctx, "products", { name: "Tea", price: 500, active: true });
  const cup = await gate.create(ctx, "products", { name: "Cup", price: 1200, active: true });
  const free = await gate.create(ctx, "products", { name: "Sample", active: true });
  const order = await gate.create(ctx, "orders", { number: "1001", ordered_on: day(0) });
  const tables = await home.apps.registry.loadTables(home.options);
  const named = (table, record) => Object.fromEntries(tables.find((entry) => entry.key === table).fields.map((field) => [field.key, record[field.id]]));
  const line = async (values) => named("order_lines", await gate.create(ctx, "order_lines", { order: order.id, ...values }));
  const priced = (made) => [made.unit_price, made.amount];

  assert.deepEqual(priced(await line({ product: tea.id, quantity: 3 })), [500, 1500], "the product's price");
  assert.deepEqual(priced(await line({ product: cup.id, quantity: 1, unit_price: 1000 })), [1000, 1000], "a price typed in stays");
  assert.deepEqual(priced(await line({ product: cup.id, quantity: 2, unit_price: 0 })), [0, 0], "0 typed in stays");
  await assert.rejects(line({ product: free.id, quantity: 1 }), { statusCode: 400, code: "apps_rule_refused", message: "Sample has no price: type this line's price, or give the product one." });
  assert.equal(named("orders", await gate.get(ctx, "orders", order.id)).total, 2500);
  // A line's save reads its product and nothing more: the same with many more products and lines.
  const saved = await queriesDuring(home.knex, () => line({ product: tea.id, quantity: 1 }));
  for (let index = 0; index < 30; index += 1) {
    const product = await gate.create(ctx, "products", { name: `Product ${index}`, price: 100 + index, active: true });
    await line({ product: product.id, quantity: 1 });
  }
  assert.equal(await queriesDuring(home.knex, () => line({ product: tea.id, quantity: 1 })), saved);
});

// An app installed before kept Unit price required, so a line left without a price was refused before the rule could
// fill it (an update adds fields and never changed a field's checks). Its update's upgrade makes Unit price optional
// (D-169 amended, 12 Dec 2026: an update may relax a check, never add one), so a line there takes its product's price
// too; its other check, never below 0, stays.
test("an app on the old Customer orders takes the update, and then a line left without a price takes its product's", async (context) => {
  const { home, ctx, takeUpdate } = await oldTemplateApp(context, { key: "orders", slug: "orders-optional", before: BEFORE });
  const { gate } = home.apps;
  const tea = await gate.create(ctx, "products", { name: "Tea", price: 500, active: true });
  const order = await gate.create(ctx, "orders", { number: "1001", ordered_on: day(0) });
  const line = (values) => gate.create(ctx, "order_lines", { order: order.id, product: tea.id, quantity: 2, ...values });
  await assert.rejects(line({}), { statusCode: 400, code: "apps_field_required", message: "Unit price is required." }, "required before its update");

  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  const lines = (await home.apps.registry.loadTables(home.options)).find((table) => table.key === "order_lines");
  const field = (key) => lines.fields.find((entry) => entry.key === key);
  assert.deepEqual([field("unit_price").options.required, field("unit_price").options.min], [undefined, 0], "optional, its minimum kept");
  const made = await line({});
  assert.deepEqual([made[field("unit_price").id], made[field("amount").id]], [500, 1000]);
  await assert.rejects(line({ unit_price: -1 }), { statusCode: 400, code: "apps_value_out_of_range" }, "never below 0, as before");
});
