import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, holdRegistryClock } from "../support/appsHome.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// Scripts' records.createMany, records.updateMany and records.markObsoleteMany (the speed pass, manyRecords.js, D-223):
// many records of one table made, changed or put away in one call, each checked as a single create, update or
// markObsolete checks it, all or none, each with its own audit entry, in the same statements for 3 records as for 40
// (one create each took 3 → 40 times its own). Invoices' lines, on the Invoices template installed on the test database.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("many records made, changed and put away at once, each checked and audited, in the same statements for 3 as for 40", async (context) => {
  // The registry's cache clock held, so a refresh of the home's tables never lands in one count and not another.
  holdRegistryClock(context);
  const home = await appsHome(context, { slug: "apps-many" });
  const { knex, apps: capability, userId, workspaceId, ctx: ctxOf } = home;
  const { gate } = capability;
  await knex("workspace_memberships").insert({ workspace_id: workspaceId, user_id: userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = ctxOf({ type: "person", id: String(userId), name: "Pat" }, { kind: "script", script: "lines" });
  const installed = await capability.installTemplate(ctx, "invoices", {});
  assert.deepEqual(installed.errors, []);
  // Published, so its rules (a line's amount) run on each line's save.
  await capability.apps.publish(ctx.actor, installed.app.slug, {}, home.options);
  const cafe = await gate.create(ctx, "organisations", { name: "Harbour Café" });
  const invoiceFor = (number) => gate.create(ctx, "invoices", { number, customer: cafe.id, issued: "2026-12-01", due: "2026-12-31", status: "Draft" });
  const linesOf = (invoice, count) => Array.from({ length: count }, (_, index) => ({ invoice: invoice.id, item: `Line ${index + 1}`, quantity: 1, unit_price: 100 * (index + 1) }));
  const audits = (action, ids) => knex("audit_events").where({ workspace_id: workspaceId, action }).whereIn("record_id", ids).count({ n: "*" }).first().then((row) => Number(row.n));
  const tables = Object.fromEntries((await home.apps.registry.loadTables(home.options)).map((table) => [table.key, table]));
  const fieldId = (table, key) => tables[table].fields.find((field) => field.key === key).id;

  await context.test("made at once: each line as one create makes it, its own audit entry, and the invoice's total follows", async () => {
    const few = await invoiceFor("INV-1");
    const many = await invoiceFor("INV-2");
    let made = [];
    const statements = [
      await queriesDuring(knex, async () => (made = await gate.createMany(ctx, "invoice_lines", linesOf(few, 3)))),
      await queriesDuring(knex, async () => (made = await gate.createMany(ctx, "invoice_lines", linesOf(many, 40))))
    ];
    assert.equal(statements[0], statements[1], `statements for 3 lines and for 40: ${statements}`);
    assert.deepEqual(made.map((line) => line[fieldId("invoice_lines", "item")]), linesOf(many, 40).map((line) => line.item));
    assert.equal(await audits("create", made.map((line) => line.id)), 40);
    const total = (await gate.get(ctx, "invoices", many.id))[fieldId("invoices", "total")];
    assert.deepEqual([made[39][fieldId("invoice_lines", "amount")], total], [4000, 82000], "each line's rule ran, and the invoice adds up its 40 lines");
  });

  await context.test("made at once, all or none: one line that fails its checks makes none", async () => {
    const invoice = await invoiceFor("INV-3");
    const lines = [...linesOf(invoice, 4), { invoice: "999999999", item: "Nowhere", quantity: 1, unit_price: 1 }];
    await assert.rejects(gate.createMany(ctx, "invoice_lines", lines), { code: "apps_link_value_missing" });
    assert.equal((await gate.read(ctx, "invoice_lines", { where: null })).records.filter((line) => line[fieldId("invoice_lines", "invoice")]?.id === invoice.id).length, 0);
    await assert.rejects(gate.createMany(ctx, "invoice_lines", linesOf(invoice, 101)), { code: "apps_many_too_many" });
  });

  const quantities = async (lines) => Promise.all(lines.map(async (line) => (await gate.get(ctx, "invoice_lines", line.id))[fieldId("invoice_lines", "quantity")]));
  const changesOf = (lines, values) => lines.map((line) => ({ id: line.id, values }));

  await context.test("changed at once: each line as one update changes it, its own audit entry, and the invoice's total follows, in the same statements for 3 as for 40", async () => {
    const few = await gate.createMany(ctx, "invoice_lines", linesOf(await invoiceFor("INV-6"), 3));
    const invoice = await invoiceFor("INV-7");
    const many = await gate.createMany(ctx, "invoice_lines", linesOf(invoice, 40));
    let changed = [];
    const statements = [
      await queriesDuring(knex, () => gate.updateMany(ctx, "invoice_lines", changesOf(few, { quantity: 2 }))),
      await queriesDuring(knex, async () => (changed = await gate.updateMany(ctx, "invoice_lines", changesOf(many, { quantity: 2 }))))
    ];
    assert.equal(statements[0], statements[1], `statements for 3 lines and for 40: ${statements}`);
    assert.deepEqual(changed.map((line) => line.id), many.map((line) => line.id));
    assert.equal(await audits("update", many.map((line) => line.id)), 40);
    const total = (await gate.get(ctx, "invoices", invoice.id))[fieldId("invoices", "total")];
    assert.deepEqual([changed[39][fieldId("invoice_lines", "amount")], total], [8000, 164000], "each line's rule ran again, and the invoice adds up its 40 lines");
  });

  await context.test("changed at once, all or none: a line that fails its checks, or isn't there, changes none", async () => {
    const lines = await gate.createMany(ctx, "invoice_lines", linesOf(await invoiceFor("INV-8"), 4));
    const elsewhere = { id: lines[3].id, values: { invoice: "999999999" } };
    await assert.rejects(gate.updateMany(ctx, "invoice_lines", [...changesOf(lines.slice(0, 3), { quantity: 5 }), elsewhere]), { code: "apps_link_value_missing" });
    await assert.rejects(gate.updateMany(ctx, "invoice_lines", [...changesOf(lines, { quantity: 5 }), { id: "999999999", values: { quantity: 5 } }]), { code: "apps_record_not_found" });
    assert.deepEqual(await quantities(lines), [1, 1, 1, 1]);
  });

  await context.test("changed at once: a line twice, a change without values, or 101 lines are refused", async () => {
    const [line] = await gate.createMany(ctx, "invoice_lines", linesOf(await invoiceFor("INV-9"), 1));
    await assert.rejects(gate.updateMany(ctx, "invoice_lines", changesOf([line, line], { quantity: 3 })), { code: "apps_many_repeated" });
    await assert.rejects(gate.updateMany(ctx, "invoice_lines", [{ id: line.id, quantity: 3 }]), { code: "apps_many_list" });
    await assert.rejects(gate.updateMany(ctx, "invoice_lines", Array.from({ length: 101 }, () => ({ id: line.id, values: { quantity: 3 } }))), { code: "apps_many_too_many" });
    assert.deepEqual(await quantities([line]), [1]);
  });

  await context.test("put away at once: each line obsolete, its own audit entry, in the same statements for 3 as for 40", async () => {
    const few = await gate.createMany(ctx, "invoice_lines", linesOf(await invoiceFor("INV-4"), 3));
    const many = await gate.createMany(ctx, "invoice_lines", linesOf(await invoiceFor("INV-5"), 40));
    const statements = [
      await queriesDuring(knex, () => gate.markObsoleteMany(ctx, "invoice_lines", few.map((line) => line.id))),
      await queriesDuring(knex, () => gate.markObsoleteMany(ctx, "invoice_lines", many.map((line) => line.id)))
    ];
    assert.equal(statements[0], statements[1], `statements for 3 lines and for 40: ${statements}`);
    assert.deepEqual(await Promise.all(many.slice(0, 2).map(async (line) => (await gate.get(ctx, "invoice_lines", line.id, { includeObsolete: true })).obsolete)), [true, true]);
    assert.equal(await audits("obsolete", many.map((line) => line.id)), 40);
    await assert.rejects(gate.markObsoleteMany(ctx, "invoice_lines", ["999999999"]), { code: "apps_record_not_found" });
  });
});
