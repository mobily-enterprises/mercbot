import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";

// A sum or count roll-up (D-140) with no linked records holds 0: nothing to count or add up is 0 (rollups.js emptyValue),
// for a record made after the roll-up was added as for one there when it was, however it's made: several at once, one,
// imported, or copied in by an upgrade (rollups.js rollupStarts). On the test database.

test("records made at once after their sum and count roll-ups were added hold 0 in each", async (context) => {
  const home = await appsHome(context, { slug: "apps-rollups-new" });
  const { registry, gate } = appsParts(home);
  const person = { type: "person", id: home.userId, name: "Pat" };
  const ctx = home.ctx(person);
  const { options } = home;
  await registry.createTable(person, { key: "invoices", fields: [{ key: "number", type: "text" }] }, options);
  await registry.createTable(person, { key: "lines", fields: [{ key: "amount", type: "money" }, { key: "invoice", type: "link", target: "invoices" }] }, options);
  const total = await registry.addField(person, "invoices", { key: "total", type: "money", rollup: { from: "lines", link: "invoice", measure: "sum", field: "amount" } }, options);
  const count = await registry.addField(person, "invoices", { key: "lines_count", type: "number", rollup: { from: "lines", link: "invoice", measure: "count" } }, options);
  const made = await gate.createMany(ctx, "invoices", [{ number: "INV-1" }, { number: "INV-2" }]);
  const stored = await Promise.all(made.map((invoice) => gate.get(ctx, "invoices", invoice.id)));
  assert.deepEqual(stored.map((invoice) => [invoice[total.id], invoice[count.id]]), [[0, 0], [0, 0]]);
  assert.deepEqual(made.map((invoice) => [invoice[total.id], invoice[count.id]]), [[0, 0], [0, 0]], "as createMany answers them");
});

/** A home with invoices whose total (a sum) and lines_count (a count) roll-ups were added after the table was made. */
async function invoicesWithRollups(context, slug) {
  const home = await appsHome(context, { slug });
  const { registry, gate } = appsParts(home);
  const person = { type: "person", id: home.userId, name: "Pat" };
  const { options } = home;
  const invoices = await registry.createTable(person, { key: "invoices", fields: [{ key: "number", type: "text" }] }, options);
  await registry.createTable(person, { key: "lines", fields: [{ key: "amount", type: "money" }, { key: "invoice", type: "link", target: "invoices" }] }, options);
  const total = await registry.addField(person, "invoices", { key: "total", type: "money", rollup: { from: "lines", link: "invoice", measure: "sum", field: "amount" } }, options);
  const count = await registry.addField(person, "invoices", { key: "lines_count", type: "number", rollup: { from: "lines", link: "invoice", measure: "count" } }, options);
  const number = invoices.fields.find((field) => field.key === "number").id;
  return { home, registry, person, gate, ctx: home.ctx(person), number, rollups: (invoice) => [invoice[total.id], invoice[count.id]] };
}

test("a record made after its sum and count roll-ups were added holds 0 in each", async (context) => {
  const { gate, ctx, rollups } = await invoicesWithRollups(context, "apps-rollups-new-one");
  const invoice = await gate.create(ctx, "invoices", { number: "INV-1" });
  assert.deepEqual(rollups(await gate.get(ctx, "invoices", invoice.id)), [0, 0]);
});

test("records imported after their sum and count roll-ups were added hold 0 in each", async (context) => {
  const { gate, ctx, number, rollups } = await invoicesWithRollups(context, "apps-rollups-new-import");
  assert.deepEqual(await gate.importRecords(ctx, "invoices", [{ [number]: "INV-1" }, { [number]: "INV-2" }]), { imported: 2, errors: [] });
  const { records } = await gate.read(ctx, "invoices", { sort: [{ field: number }] });
  assert.deepEqual(records.map(rollups), [[0, 0], [0, 0]]);
});

test("records an upgrade copies in after their sum and count roll-ups were added hold 0 in each", async (context) => {
  const { home, registry, person, gate, ctx, number, rollups } = await invoicesWithRollups(context, "apps-rollups-new-copy");
  await registry.createTable(person, { key: "old_invoices", fields: [{ key: "ref", type: "text" }] }, home.options);
  for (const ref of ["INV-1", "INV-2"]) await gate.create(ctx, "old_invoices", { ref });
  const { steps } = await gate.upgrade(ctx, [{ copy: { from: "old_invoices", to: "invoices", values: { number: "ref" } } }]);
  assert.deepEqual(steps, [{ copy: "Old invoices to Invoices", copied: 2, marked: 0 }]);
  const { records } = await gate.read(ctx, "invoices", { sort: [{ field: number }] });
  assert.deepEqual(records.map(rollups), [[0, 0], [0, 0]]);
});
