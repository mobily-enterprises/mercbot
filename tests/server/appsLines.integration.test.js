import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, holdRegistryClock } from "../support/appsHome.mjs";
import { queriesAndAnswer } from "../support/queryCount.mjs";

// Line items through a screen (D-140): an invoice's screen lists its own lines, adds one already linked to it, edits
// one in the dialog its Edit opens, and removes one, never touching or showing another invoice's lines.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

/**
 * A home of the test's own with invoices and their lines, two invoices (INV-2 with a chair), and the published
 * Invoices app whose invoice screen has a lines part: its `lines_1` query lists the invoice's lines.
 */
async function invoices(context, slug) {
  const home = await appsHome(context, { slug });
  const { userId, options } = home;
  const { registry, gate, apps, runtime } = home.apps;
  const person = { type: "person", id: userId, name: "Pat" };
  const ctx = home.ctx(person);
  await registry.createTable(person, { key: "invoices", fields: [{ key: "number", type: "text", required: true }] }, options);
  const lineTable = await registry.createTable(person, {
    key: "invoice_lines",
    fields: [{ key: "item", type: "text", required: true }, { key: "quantity", type: "number" }, { key: "price", type: "money" }, { key: "invoice", type: "link", target: "invoices" }]
  }, options);
  const first = await gate.create(ctx, "invoices", { number: "INV-1" });
  const second = await gate.create(ctx, "invoices", { number: "INV-2" });
  await gate.create(ctx, "invoice_lines", { item: "Chair", quantity: 1, price: 5000, invoice: second.id });
  await apps.createApp(person, { name: "Invoices" }, options);
  const definition = {
    home: "invoice",
    screens: {
      invoice: {
        params: { id: { type: "string" } },
        data: { invoice: { record: "invoices", id: "=params.id" } },
        content: [
          { type: "text", value: "=data.invoice.number" },
          {
            type: "lines",
            label: "Lines",
            record: "=data.invoice",
            table: "invoice_lines",
            link: "invoice",
            columns: [{ label: "Item", value: "=row.item" }, { label: "Qty", value: "=string(row.quantity)" }],
            fields: ["item", "quantity", "price"]
          }
        ]
      }
    }
  };
  assert.deepEqual((await apps.saveDraft(person, "invoices", definition, "v1", options)).errors, []);
  await apps.publish(person, "invoices", {}, options);
  const appId = (await apps.find("invoices", options)).id;
  return { home, ctx, gate, runtime, appId, first, second, lineTable };
}

test("an invoice's lines: listed, added linked, edited in a dialog, removed, and only its own", async (context) => {
  const { ctx, runtime, appId, first, second } = await invoices(context, "apps-lines");
  const params = { id: first.id };
  const call = { slug: appId, version: "live", screen: "invoice", params };
  const lines = async (on = params) => (await runtime.query(ctx, { ...call, params: on, query: "lines_1" })).records;
  const press = (path, extra = {}) => runtime.action(ctx, { ...call, path, ...extra });

  assert.deepEqual(await lines(), [], "INV-1 has none yet; INV-2's chair isn't its");
  // Add line opens its dialog (D-167), whose form adds the line.
  assert.deepEqual((await press("content/1/content/2/do")).effects, [{ openDialog: "line_add_1" }]);
  const added = await press("content/1/content/3/content/0/buttons/0/do", { values: { item: "Desk", quantity: 2, price: 15000 } });
  assert.deepEqual(added.effects, [{ closeDialog: "line_add_1" }]);
  const [desk] = await lines();
  assert.deepEqual([desk.item, desk.quantity, desk.invoice], ["Desk", 2, { id: first.id, label: "INV-1", obsolete: false, missing: false }], "added, linked to INV-1 by itself");

  const opened = await press("content/1/content/1/rowActions/0/do", { row: desk.id });
  assert.deepEqual(opened.effects, [{ set: { state: "line_1", value: desk.id } }, { openDialog: "line_1" }], "Edit sets the line and opens the dialog");
  const edited = await runtime.query(ctx, { ...call, query: "line_1", state: { line_1: desk.id } });
  assert.equal(edited.record.item, "Desk", "the dialog's form reads the line");
  await press("content/1/content/4/content/0/buttons/0/do", { values: { quantity: 3 }, state: { line_1: desk.id } });
  assert.equal((await lines())[0].quantity, 3, "saved from the dialog");

  await press("content/1/content/1/rowActions/1/do", { row: desk.id });
  assert.deepEqual(await lines(), [], "removed");
  assert.deepEqual((await lines({ id: second.id })).map((row) => row.item), ["Chair"], "INV-2's line untouched");
});

test("an invoice's lines are read in the same statements for 2 lines as for 60", async (context) => {
  // The registry's cache clock held, so a refresh of the home's tables never lands in one count and not another.
  holdRegistryClock(context);
  const { home, ctx, gate, runtime, appId, first, lineTable } = await invoices(context, "apps-lines-counts");
  const field = (key) => lineTable.fields.find((entry) => entry.key === key).id;
  const add = (from, to) => gate.importRecords(ctx, "invoice_lines", Array.from({ length: to - from }, (_, index) => ({
    [field("item")]: `Item ${from + index}`, [field("quantity")]: "1", [field("price")]: "2.50", [field("invoice")]: first.id
  })));
  const call = { slug: appId, version: "live", screen: "invoice", params: { id: first.id } };
  const read = async () => {
    const { answer: { records }, queries: sent } = await queriesAndAnswer(home.knex, () => runtime.query(ctx, { ...call, query: "lines_1" }));
    return { sent, lines: records.length };
  };
  await add(0, 2);
  await read(); // the app's screen, read once and kept
  const few = await read();
  await add(2, 60);
  const many = await read();
  assert.deepEqual([few.lines, many.lines], [2, 60]);
  assert.equal(many.sent, few.sent);
});
