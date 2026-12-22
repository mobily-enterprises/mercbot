import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// A roll-up of a calculated amount (D-140, amended by D-334): an invoice's total of its lines' quantity × price, a
// calculated field the database works out (arithmetic over number fields), added up in the grouped read itself, each
// line rounded to whole cents as its own amount shows. A calculated field of any other kind is refused, a change of the
// formula works every total out again (or is refused when the database could no longer), and keeping the totals costs
// the same however many lines an invoice has. On the test database.

/** A home with invoices and their lines, whose `amount` is calculated: `=quantity * price`, money. */
async function invoicing(context, slug) {
  const home = await appsHome(context, { slug });
  const { registry, gate } = appsParts(home, { context });
  const person = { type: "person", id: home.userId, name: "Pat" };
  const ctx = home.ctx(person);
  const { options } = home;
  await registry.createTable(person, { key: "invoices", fields: [{ key: "number", type: "text" }] }, options);
  await registry.createTable(person, {
    key: "lines",
    fields: [
      { key: "item", type: "text" },
      { key: "quantity", type: "number" },
      { key: "price", type: "money" },
      { key: "invoice", type: "link", target: "invoices" },
      { key: "amount", type: "money", formula: "=quantity * price" },
      { key: "label", type: "text", formula: "=item + \"!\"" },
      { key: "capped", type: "money", formula: "=price > 1000.0 ? 1000.0 : price" }
    ]
  }, options);
  const fieldOf = async (table, key) => (await registry.loadTables(options)).find((entry) => entry.key === table).fields.find((entry) => entry.key === key);
  const add = (key, rollup, type = "money") => registry.addField(person, "invoices", { key, type, rollup: { from: "lines", link: "invoice", ...rollup } }, options);
  const totalOf = async (invoice, key = "total") => (await gate.get(ctx, "invoices", invoice.id))[(await fieldOf("invoices", key)).id];
  return { ...home, registry, gate, person, ctx, fieldOf, add, totalOf };
}

test("an invoice's total adds up its lines' quantity × price, and follows their every change", async (context) => {
  const { gate, ctx, add, totalOf } = await invoicing(context, "apps-rollup-calc");
  const invoice = await gate.create(ctx, "invoices", { number: "INV-1" });
  await add("total", { measure: "sum", field: "amount" });
  assert.equal(await totalOf(invoice), 0, "no lines yet");
  const chairs = await gate.create(ctx, "lines", { item: "Chair", quantity: 4, price: 2500, invoice: invoice.id });
  await gate.create(ctx, "lines", { item: "Desk", quantity: 1, price: 15000, invoice: invoice.id });
  assert.equal(await totalOf(invoice), 25000, "4 × $25 + 1 × $150");
  await gate.update(ctx, "lines", chairs.id, { quantity: 6 });
  assert.equal(await totalOf(invoice), 30000, "a quantity changed");
  await gate.markObsolete(ctx, "lines", chairs.id);
  assert.equal(await totalOf(invoice), 15000, "a line removed");
});

test("a roll-up added later starts with each invoice's lines' amounts worked out, each line in whole cents", async (context) => {
  const { gate, ctx, add, totalOf } = await invoicing(context, "apps-rollup-calc-start");
  const invoice = await gate.create(ctx, "invoices", { number: "INV-1" });
  const empty = await gate.create(ctx, "invoices", { number: "INV-2" });
  // 1.5 × 333 is 499.5, which the line shows as 500; 2.5 × 101 is 252.5, shown as 253; an empty quantity reads as 0.
  await gate.create(ctx, "lines", { item: "Glue", quantity: 1.5, price: 333, invoice: invoice.id });
  await gate.create(ctx, "lines", { item: "Tape", quantity: 2.5, price: 101, invoice: invoice.id });
  await gate.create(ctx, "lines", { item: "Note", price: 999, invoice: invoice.id });
  await add("total", { measure: "sum", field: "amount" });
  await add("largest", { measure: "max", field: "amount" });
  assert.deepEqual(
    [await totalOf(invoice), await totalOf(invoice, "largest"), await totalOf(empty), await totalOf(empty, "largest")],
    [753, 500, 0, null]
  );
});

test("a roll-up of a stored field still adds it up beside one of a calculated amount", async (context) => {
  const { gate, ctx, add, totalOf } = await invoicing(context, "apps-rollup-calc-stored");
  const invoice = await gate.create(ctx, "invoices", { number: "INV-1" });
  await add("total", { measure: "sum", field: "amount" });
  await add("prices", { measure: "sum", field: "price" });
  await gate.create(ctx, "lines", { item: "Chair", quantity: 3, price: 2000, invoice: invoice.id });
  assert.deepEqual([await totalOf(invoice), await totalOf(invoice, "prices")], [6000, 2000]);
});

test("a roll-up of a calculated field the database can't work out is refused, naming it", async (context) => {
  const { add } = await invoicing(context, "apps-rollup-calc-refused");
  const refused = async (key, field) => {
    const { code, message } = await add(key, { measure: "sum", field }).catch((error) => error);
    return { code, message };
  };
  assert.deepEqual(await refused("capped_total", "capped"), {
    code: "apps_rollup_invalid",
    message: "A roll-up can add up capped only when its formula is arithmetic (+ - * /) over lines's number fields, which the database works out, and it isn't: add up a stored field instead."
  });
  assert.deepEqual(await refused("labels", "label"), {
    code: "apps_rollup_invalid",
    message: 'A roll-up sum needs a stored number or money field of lines ("field"), and "label" isn\'t one.'
  }, "a calculated text isn't a number");
});

test("a new formula of a calculated amount works every total out again", async (context) => {
  const { registry, gate, person, ctx, options, add, fieldOf, totalOf } = await invoicing(context, "apps-rollup-calc-formula");
  const invoice = await gate.create(ctx, "invoices", { number: "INV-1" });
  await gate.create(ctx, "lines", { item: "Chair", quantity: 4, price: 2500, invoice: invoice.id });
  await add("total", { measure: "sum", field: "amount" });
  await registry.changeFormula(person, (await fieldOf("lines", "amount")).id, "=quantity * price * 2.0", options);
  assert.equal(await totalOf(invoice), 20000);
});

test("a calculated amount a roll-up adds up keeps a formula the database works out", async (context) => {
  const { registry, gate, person, ctx, options, add, fieldOf, totalOf } = await invoicing(context, "apps-rollup-calc-kept");
  const invoice = await gate.create(ctx, "invoices", { number: "INV-1" });
  await gate.create(ctx, "lines", { item: "Chair", quantity: 4, price: 2500, invoice: invoice.id });
  await add("total", { measure: "sum", field: "amount" });
  const amount = await fieldOf("lines", "amount");
  const { code, message } = await registry.changeFormula(person, amount.id, "=quantity > 0.0 ? quantity * price : 0.0", options).catch((error) => error);
  assert.deepEqual({ code, message }, {
    code: "apps_rollup_formula",
    message: "Total on invoices adds up amount, so its formula stays arithmetic (+ - * /) over lines's number fields, which the database works out."
  });
  assert.equal((await fieldOf("lines", "amount")).options.formula, amount.options.formula, "the formula is as it was");
  assert.equal(await totalOf(invoice), 10000);
});

test("a line's change costs the same however many lines its invoice has, and the start the same however many lines there are", async (context) => {
  const { knex, gate, ctx, add, fieldOf, totalOf } = await invoicing(context, "apps-rollup-calc-cost");
  const small = await gate.create(ctx, "invoices", { number: "SMALL" });
  const big = await gate.create(ctx, "invoices", { number: "BIG" });
  const ids = Object.fromEntries(await Promise.all(["item", "quantity", "price", "invoice"].map(async (key) => [key, (await fieldOf("lines", key)).id])));
  const lines = (invoice, count) => Array.from({ length: count }, (_, index) => ({ [ids.item]: `Line ${index}`, [ids.quantity]: "2", [ids.price]: "1.00", [ids.invoice]: invoice }));
  assert.deepEqual((await gate.importRecords(ctx, "lines", lines(small.id, 3))).errors, []);
  const fewStart = await queriesDuring(knex, () => add("few", { measure: "sum", field: "amount" }), { matching: /group by/iu });
  assert.deepEqual((await gate.importRecords(ctx, "lines", lines(big.id, 300))).errors, []);
  const manyStart = await queriesDuring(knex, () => add("total", { measure: "sum", field: "amount" }), { matching: /group by/iu });
  assert.equal(manyStart, fewStart, "a start reads as many groups for 303 lines as for 3");
  assert.deepEqual([await totalOf(small), await totalOf(big)], [600, 60000]);

  const smallLine = await gate.create(ctx, "lines", { item: "Extra", quantity: 2, price: 100, invoice: small.id });
  const bigLine = await gate.create(ctx, "lines", { item: "Extra", quantity: 2, price: 100, invoice: big.id });
  const change = (line) => queriesDuring(knex, () => gate.update(ctx, "lines", line.id, { quantity: 3 }));
  assert.equal(await change(bigLine), await change(smallLine), "a line of a 301-line invoice costs what a 4-line one's does");
  assert.deepEqual([await totalOf(small), await totalOf(big)], [900, 60300]);
});

