import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { rollupTables } from "../../packages/apps/src/server/rollups.js";

// Roll-ups over roll-ups (D-140) follow on at most three tables up (rollups.js DEPTH): a write of a line updates its
// invoice's total, the invoice's client's, and the client's region's, and stops there; a country adding up its regions
// keeps the total it had. On the test database.

/** Lines, invoices, clients, regions and countries, each above adding up the amounts of the one below. */
async function chain(context) {
  const home = await appsHome(context, { slug: "apps-rollups-depth" });
  const { registry, gate } = appsParts(home);
  const person = { type: "person", id: home.userId, name: "Pat" };
  const ctx = home.ctx(person);
  const { options } = home;
  await registry.createTable(person, { key: "countries", fields: [{ key: "name", type: "text" }] }, options);
  await registry.createTable(person, { key: "regions", fields: [{ key: "name", type: "text" }, { key: "country", type: "link", target: "countries" }] }, options);
  await registry.createTable(person, { key: "clients", fields: [{ key: "name", type: "text" }, { key: "region", type: "link", target: "regions" }] }, options);
  await registry.createTable(person, { key: "invoices", fields: [{ key: "number", type: "text" }, { key: "client", type: "link", target: "clients" }] }, options);
  await registry.createTable(person, { key: "lines", fields: [{ key: "item", type: "text" }, { key: "amount", type: "money" }, { key: "invoice", type: "link", target: "invoices" }] }, options);
  const total = (table, from, link, field) => registry.addField(person, table, { key: "total", type: "money", rollup: { from, link, measure: "sum", field } }, options);
  /** The four totals, each added once the one below it is (a roll-up starts worked out for every record there is). */
  async function addTotals() {
    await total("invoices", "lines", "invoice", "amount");
    await total("clients", "invoices", "client", "total");
    await total("regions", "clients", "region", "total");
    await total("countries", "regions", "country", "total");
    return registry.loadTables(options);
  }
  return { gate, ctx, addTotals };
}

test("a line's write updates the totals three tables up, and leaves the fourth as it was", async (context) => {
  const { gate, ctx, addTotals } = await chain(context);
  const spain = await gate.create(ctx, "countries", { name: "Spain" });
  const north = await gate.create(ctx, "regions", { name: "North", country: spain.id });
  const acme = await gate.create(ctx, "clients", { name: "Acme", region: north.id });
  const invoice = await gate.create(ctx, "invoices", { number: "INV-1", client: acme.id });
  await gate.create(ctx, "lines", { item: "Chair", amount: 5000, invoice: invoice.id });
  const tables = await addTotals();
  const totalOf = async (key, id) => (await gate.get(ctx, key, id))[tables.find((table) => table.key === key).fields.find((field) => field.key === "total").id];
  const totals = async () => [
    await totalOf("invoices", invoice.id),
    await totalOf("clients", acme.id),
    await totalOf("regions", north.id),
    await totalOf("countries", spain.id)
  ];
  assert.deepEqual(await totals(), [5000, 5000, 5000, 5000], "each total worked out as it was added");
  await gate.create(ctx, "lines", { item: "Desk", amount: 2000, invoice: invoice.id });
  assert.deepEqual(await totals(), [7000, 7000, 7000, 5000]);
});

test("the tables a write's roll-ups can change are the three above it", async (context) => {
  const { addTotals } = await chain(context);
  const tables = await addTotals();
  const lines = tables.find((table) => table.key === "lines");
  assert.deepEqual(rollupTables(tables, lines).map((table) => table.key), ["invoices", "clients", "regions"]);
});
