import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts, botDirectoryOf } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { buildAppTools } from "../../packages/bots/src/server/appTools.js";
import { compileWhere } from "../../packages/apps/src/shared/where.js";

// The Builder reads its guide in the reply that builds (D-190): these replies have.
const READ_GUIDE = new Set(["Building apps"]);

// Calculated fields and named formulas (D-78), as the Builder makes them and everyone reads them: a calculated field is
// never stored, so every read works it out from the record as it is now, through the data gate (lists, records,
// totals), in screens, in a draft tried on practice data, and in the bots' tools.

const definition = {
  home: "list",
  formulas: {
    with_vat: { params: ["amount"], formula: "=amount * 1.2" },
    caption: { params: ["item", "cents"], formula: '=item + ": " + string(int(with_vat(cents))) + " with VAT"' }
  },
  screens: {
    list: {
      data: {
        byItem: { from: "orders", groupBy: "item", sum: "total", grandTotal: true }
      },
      content: [
        // A table's records are shown with a records piece (D-177).
        { type: "records", kind: "table", from: "orders", sort: "item", columns: [{ label: "Item", value: "=row.item" }, { label: "Total", value: "=row.total" }, { label: "Caption", value: "=caption(row.item, row.total)" }], open: false, add: false, empty: "Nothing here yet." },
        { type: "totals", label: "By item", rows: "=data.byItem" },
        { type: "form", table: "orders", fields: ["item", "price", "quantity", "total"], buttons: [{ type: "button", label: "Add", do: [{ create: { table: "orders", values: "=form.values" } }] }] }
      ]
    }
  }
};

test("calculated fields and named formulas", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const records = botDirectoryOf(knex);
  const home = await appsHome(cleanup, { slug: "apps-calc", knex, records });
  const { apps, userId, workspaceId, options: call } = home;
  const { registry, gate, runtime } = apps;
  const [bot] = await knex("bots").insert({ made_by: userId, workspace_id: workspaceId, name: "Builder", color: "#1E86FC" }).returning("id");
  const botId = bot.id;
  cleanup.after(() => knex("bots").where({ id: botId }).del());
  const builder = buildAppTools({ apps, directory: records.directory, call, botId, conversationId: null, userId: null, isBuilder: true, skillsRead: READ_GUIDE, after: [], attempted: [], via: null });
  const run = (tool, input) => tool.execute(input, {});
  const person = { type: "person", id: userId, name: "Pat" };
  const data = { options: call, actor: person, via: { kind: "data" } };

  let orders = null;
  const id = (key) => orders.fields.find((field) => field.key === key).id;
  let mug = null;
  await context.test("the Builder makes a table with calculated fields, stored by the ids of the fields they use", async () => {
    // The Builder makes a table with calculated fields; the title is the first stored text field.
    const made = await run(builder.tableCreate, {
      key: "orders",
      fields: [
        { key: "total", type: "money", formula: "=price * quantity" },
        { key: "item", type: "text", required: true },
        { key: "price", type: "money" },
        { key: "quantity", type: "number" },
        { key: "big", type: "yesno", formula: "=total > 10000.0" }
      ]
    });
    assert.equal(made.status, "created", JSON.stringify(made));
    orders = (await registry.loadTables(call)).find((table) => table.key === "orders");
    assert.equal(orders.titleFieldId, id("item"));
    assert.equal(orders.fields.find((field) => field.key === "total").options.formula, `=${id("price")} * ${id("quantity")}`, "stored by ids");
  });

  await context.test("a calculated field's mistakes come back precisely, and nothing is made", async () => {
    const cycle = await run(builder.tableCreate, { key: "cycles", fields: [{ key: "a", type: "number", formula: "=b + 1.0" }, { key: "b", type: "number", formula: "=a * 2.0" }] });
    assert.equal(cycle.error, "a: a can't be worked out from itself: a → b → a.");
    assert.equal((await registry.loadTables(call)).some((table) => table.key === "cycles"), false);
    assert.equal((await run(builder.fieldAdd, { table: "orders", key: "net", type: "money", formula: "=totl / 1.2" })).error, "net: orders has no field \"totl\". Did you mean \"total\"?");
    assert.equal((await run(builder.fieldAdd, { table: "orders", key: "net", type: "money", formula: "=total / 1.2", required: true })).error, "A calculated field can't be required: nobody fills it in.");
    assert.equal((await run(builder.fieldAdd, { table: "orders", key: "kind", type: "choice", choices: ["A"], formula: '="A"' })).error, "A choice field can't be calculated: a calculated field is text, number, money, date, yesno.");
    assert.equal((await run(builder.fieldAdd, { table: "orders", key: "net", type: "money", formula: "=total / 1.2" })).status, "added");
    orders = (await registry.loadTables(call)).find((table) => table.key === "orders");
  });

  await context.test("a record's calculated values are worked out on every read, never set", async () => {
    mug = await run(builder.dataCreate, { table: "orders", values: { item: "Mug", price: 1250, quantity: 4 } });
    assert.deepEqual([mug.record.total, mug.record.big, mug.record.net], [5000, false, 4167]);
    assert.equal((await run(builder.dataCreate, { table: "orders", values: { item: "Desk", total: 1 } })).error, "Total is calculated from the record's other fields, so it can't be set.");
    await gate.create(data, "orders", { item: "Desk", price: 25000, quantity: 1 });
    const changed = await run(builder.dataUpdate, { table: "orders", id: mug.record.id, values: { quantity: 10 } });
    assert.deepEqual([changed.record.total, changed.record.big], [12500, true], "an edit changes the calculated values at once");
    const listed = await gate.read(data, "orders", { sort: [{ field: id("total"), desc: true }] });
    assert.deepEqual(listed.records.map((record) => [record[id("item")], record[id("total")]]), [["Mug", 12500], ["Desk", 25000]], "a sort by a calculated field is left out");
  });

  await context.test("totals of a calculated field are worked out from the records, and grouping by one is refused", async () => {
    const byItem = await gate.totals(data, "orders", { groupBy: id("item"), measure: "sum", field: id("total") });
    assert.deepEqual(byItem.map((row) => [row.key, row.count, row.total]), [["Desk", 1, 25000], ["Mug", 1, 12500]]);
    assert.deepEqual(await gate.grandTotal(data, "orders", { measure: "avg", field: id("total") }), { count: 2, total: 18750 });
    await assert.rejects(gate.totals(data, "orders", { groupBy: id("big"), measure: "count" }), { message: "Big is calculated, so records can't be grouped by it: group by a field it is worked out from.", code: "apps_calculated_group" });
  });

  await context.test("the bots' tools say what a calculated field is, and filter and sort by an arithmetic one (D-140)", async () => {
    const tables = await run(builder.dataTables, {});
    const totalField = tables.tables.find((table) => table.table === "orders").fields.find((field) => field.name === "total");
    assert.deepEqual(totalField, { name: "total", label: "Total", type: "money", calculated: "=price * quantity" });
    assert.equal((await run(builder.dataQuery, { table: "orders", where: "total > 20000.0" })).total, 1, "only the desk is worth over $200");
    assert.deepEqual(JSON.parse((await run(builder.dataQuery, { table: "orders", sort: "-total" })).records.split("\n")[1]).map((record) => record.item), ["Desk", "Mug"], "the desk first");
    assert.deepEqual(await run(builder.dataQuery, { table: "orders", where: "big" }), { error: "\"big\" can't be turned into a database query" }, "a yes/no worked out still can't");
  });

  await context.test("a changed formula shows at once; a cycle or a stored field is refused", async () => {
    assert.equal((await run(builder.fieldFormula, { table: "orders", field: "total", formula: "=price * quantity * 1.1" })).status, "changed");
    assert.equal((await gate.get(data, "orders", mug.record.id))[id("total")], 13750);
    assert.equal((await run(builder.fieldFormula, { table: "orders", field: "total", formula: "=net * 1.2" })).error, "total: total can't be worked out from itself: total → net → total.");
    assert.equal((await run(builder.fieldFormula, { table: "orders", field: "price", formula: "=1.0" })).error, "price isn't a calculated field: its values are typed in, not worked out.");
    await run(builder.fieldFormula, { table: "orders", field: "total", formula: "=price * quantity" });
    const audit = await knex("audit_events").where({ workspace_id: workspaceId, action: "schema" }).orderBy("id", "desc").first();
    assert.deepEqual(Object.keys(audit.changes), ["changedFormula"]);
  });

  await context.test("an app's named formula runs in a draft's tryout and live, and its form never writes a calculated field", async () => {
    // An app with a named formula: tried on practice data as a draft, then live; the form shows and never sends total.
    assert.equal((await run(builder.appCreate, { name: "Orders" })).slug, "orders");
    const saved = await run(builder.appSaveDraft, { slug: "orders", definition, summary: "Orders" });
    assert.equal(saved.status, "draft saved", JSON.stringify(saved));
    const tried = await run(builder.appTry, { slug: "orders" });
    const [list, totals] = tried.shown.parts;
    assert.deepEqual(list.rows.map((row) => row.cells), [["Desk", "250.00", "Desk: 30000 with VAT"], ["Mug", "125.00", "Mug: 15000 with VAT"]], JSON.stringify(tried));
    assert.deepEqual(totals.groups.map((group) => [group.label, group.value]), [["Desk", "250.00"], ["Mug", "125.00"]]);
    assert.equal(totals.grandTotal, "375.00");
    const added = await run(builder.appTry, { slug: "orders", press: "Add", values: { item: "Lamp", price: 3000, quantity: 2, total: 1 } });
    assert.equal(added.error, undefined, JSON.stringify(added));
    assert.deepEqual(added.shown.parts[0].rows.map((row) => row.cells), [["Desk", "250.00", "Desk: 30000 with VAT"], ["Lamp", "60.00", "Lamp: 7200 with VAT"], ["Mug", "125.00", "Mug: 15000 with VAT"]], "the Lamp at 2 × 30.00, never the total the form sent");
    await apps.apps.publish(person, "orders", {}, call);
    const ctx = { options: call, actor: person };
    const live = await runtime.query(ctx, { slug: "orders", screen: "list", query: "orders_shown" }); // the records piece's own query
    assert.deepEqual(live.records.map((record) => [record.item, record.total, record.big]), [["Desk", 25000, true], ["Mug", 12500, true]]);
    const sums = await runtime.query(ctx, { slug: "orders", screen: "list", query: "byItem" });
    assert.equal(sums.grandTotal.total, 37500);
    await runtime.action(ctx, { slug: "orders", screen: "list", path: "content/2/buttons/0/do", values: { item: "Pen", price: 150, quantity: 3, total: 999999 } });
    const pen = (await gate.read(data, "orders")).records.find((record) => record[id("item")] === "Pen");
    assert.equal(pen[id("total")], 450, "what the form sent for total was never written");
  });

  await context.test("an import skips a calculated column", async () => {
    // An import skips a calculated column (an exported sheet has them).
    const imported = await gate.importRecords(data, "orders", [{ [id("item")]: "Cup", [id("price")]: "2.00", [id("quantity")]: "2", [id("total")]: "999" }]);
    assert.deepEqual(imported, { imported: 1, errors: [] });
  });

  await context.test("removing a field a calculated one uses says so, and it shows nothing until its formula changes", async () => {
    const impact = await apps.apps.fieldImpact(id("price"), call);
    assert.deepEqual(impact.calculated.map((field) => field.key).sort(), ["big", "net", "total"]);
    await apps.apps.removeField(person, id("price"), call);
    const after = await gate.get(data, "orders", mug.record.id);
    assert.deepEqual([after[id("total")], after[id("big")], after[id("net")]], [null, null, null]);
    const attention = (await run(builder.dataTables, {})).tables.find((table) => table.table === "orders").fields.find((field) => field.name === "total");
    assert.equal(attention.needsAttention, "it uses a field that was removed, so it shows \"—\": change its formula with field_formula.");
  });
});

test("a calculated field's totals by week or month of a date fold into periods, as a stored field's do", async (context) => {
  const home = await appsHome(context, { slug: "apps-calc-periods" });
  const { registry, gate } = appsParts(home, { context });
  const person = { type: "person", id: String(home.userId), name: "Tester" };
  const ctx = home.ctx(person, { kind: "data" });
  const sales = await registry.createTable(person, {
    key: "sales",
    fields: [
      { key: "item", type: "text" },
      { key: "sold_on", type: "date" },
      { key: "price", type: "money" },
      { key: "quantity", type: "number" },
      { key: "total", type: "money", formula: "=price * quantity" },
      { key: "paid", type: "money" }
    ]
  }, home.options);
  const id = (key) => sales.fields.find((field) => field.key === key).id;
  // Monday 5 and Wednesday 7 January are one week, Wednesday 14 the next; 2 February another month. `paid` is stored
  // as each sale's total.
  for (const [day, price, quantity] of [["2026-01-05", 100, 2], ["2026-01-07", 300, 1], ["2026-01-14", 50, 4], ["2026-02-02", 1000, 1]]) {
    await gate.create(ctx, "sales", { item: day, sold_on: day, price, quantity, paid: price * quantity });
  }
  const by = async (period, measure, field) => (await gate.totals(ctx, "sales", { groupBy: id("sold_on"), by: period, measure, field: id(field) }))
    .map((row) => [row.key, row.count, row.total]);

  assert.deepEqual(await by("month", "sum", "total"), [["2026-01-01", 3, 700], ["2026-02-01", 1, 1000]]);
  assert.deepEqual(await by("week", "sum", "total"), [["2026-01-05", 2, 500], ["2026-01-12", 1, 200], ["2026-02-02", 1, 1000]]);
  assert.deepEqual(await by("month", "avg", "total"), [["2026-01-01", 3, 700 / 3], ["2026-02-01", 1, 1000]]);
  for (const [period, measure] of [["month", "sum"], ["week", "sum"], ["month", "avg"], ["year", "sum"]]) {
    assert.deepEqual(await by(period, measure, "total"), await by(period, measure, "paid"), `${measure} by ${period}`);
  }
});

test("a calculated sum past its bound is refused unread, and two formula changes at once can't make a loop", async (context) => {
  const home = await appsHome(context, { slug: "apps-calc-bounds" });
  const { knex, userId, options } = home;
  // A sum is worked out from at most 5,000 records; only the work's own queries are counted.
  const { registry, gate } = appsParts(home, { context });
  const person = { type: "person", id: String(userId), name: "Tester" };
  const ctx = home.ctx(person, { kind: "data" });
  const lines = await registry.createTable(person, {
    key: "lines",
    fields: [
      { key: "item", type: "text" },
      { key: "price", type: "money" },
      { key: "quantity", type: "number" },
      { key: "total", type: "money", formula: "=price * quantity" },
      { key: "a", type: "number", formula: "=quantity + 1.0" },
      { key: "b", type: "number", formula: "=quantity * 2.0" }
    ]
  }, options);
  const id = (key) => lines.fields.find((field) => field.key === key).id;
  for (const [item, price] of [["A", 100], ["B", 200], ["C", 300], ["D", 400]]) await gate.create(ctx, "lines", { item, price, quantity: 2 });
  // 4,997 more, at 1 each, in one statement into the table's own slots (each with its id, as the record store gives
  // one): 5,001 in all, one past the bound.
  const tenant = `ws:${home.workspaceId}`;
  const slots = new Map((await knex("any_field_configs as f").join("any_resource_configs as r", "r.id", "f.resource_config_id")
    .where({ "r.tenant_id": tenant, "r.resource": lines.id }).select("f.field_name", "f.slot_column")).map((row) => [row.field_name, row.slot_column]));
  await knex.raw(
    "insert into any_records (tenant_id, resource, logical_id, ??, ??, ??) select ?, ?, 'filler-' || n, 'filler', 1, 1 from generate_series(1, 4997) as n",
    [slots.get(id("item")), slots.get(id("price")), slots.get(id("quantity")), tenant, lines.id]
  );

  // Past the bound, the records are counted and the sum refused without reading them.
  const sum = (where = null) => gate.grandTotal(ctx, "lines", { where, measure: "sum", field: id("total") });
  const sent = await queriesDuring(knex, () => assert.rejects(sum(), {
    code: "apps_calculated_totals_too_many",
    message: "Total is calculated, so its sum is worked out from the records, and there are more than 5000: filter them first."
  }));
  assert.equal(sent, 1, "one count, no page of records");
  // At the bound, every one of its 5,000 records is read and added up: A, B and C at 2 each, and the 4,997 at 1.
  const plan = compileWhere({ [id("item")]: "string" }, `=${id("item")} != "D"`);
  assert.deepEqual(await sum({ plan, variables: {}, values: {} }), { count: 5000, total: 1200 + 4997 });

  // Each change checks the table's fields as the other left them, on any server (D-15): a loop is never stored.
  const changes = await Promise.allSettled([
    registry.changeFormula(person, id("a"), "=b + 1.0", options),
    registry.changeFormula(person, id("b"), "=a * 2.0", options)
  ]);
  assert.deepEqual(changes.map((change) => change.status).sort(), ["fulfilled", "rejected"], JSON.stringify(changes));
  assert.ok(["a: a can't be worked out from itself: a → b → a.", "b: b can't be worked out from itself: b → a → b."].includes(changes.find((change) => change.status === "rejected").reason.message), JSON.stringify(changes));
});
