import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { addMember, ownerMember } from "../support/homeMembers.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// Lookup fields (D-334): an invoice shows its client's email through its link, read-only and never stored, so it is the
// client's email as it is now with no rule copying it; a lookup of a lookup reads on through the next link; nobody sets
// one; lists can't filter or sort by one yet, and say why; a lookup names a link of its table and a field of the table
// that link points to, and never comes back to itself; one into a table the reader may not see is empty; and reading
// a page of records with lookups costs the same however many records there are.

/** A home with clients, their invoices and the invoices' lines, on parts whose tables stay cached (steady counts). */
async function invoicing(context, slug, cleanup = context) {
  const home = await appsHome(cleanup, { slug });
  const { registry, gate } = appsParts(home, { context });
  const person = { type: "person", id: home.userId, name: "Pat" };
  const ctx = home.ctx(person);
  const { options } = home;
  await registry.createTable(person, { key: "clients", fields: [{ key: "name", type: "text" }, { key: "email", type: "email" }, { key: "paid", type: "money" }] }, options);
  await registry.createTable(person, { key: "invoices", fields: [{ key: "number", type: "text" }, { key: "client", type: "link", target: "clients" }] }, options);
  await registry.createTable(person, { key: "lines", fields: [{ key: "item", type: "text" }, { key: "invoice", type: "link", target: "invoices" }] }, options);
  const fieldsOf = async (table) => (await registry.loadTables(options)).find((entry) => entry.key === table).fields;
  /** A record as read, its values by field key. */
  const byKeys = async (table, record) => Object.fromEntries((await fieldsOf(table)).map((field) => [field.key, record[field.id]]));
  const read = async (table, id, as = ctx) => byKeys(table, await gate.get(as, table, id));
  const add = (table, key, more) => registry.addField(person, table, { key, type: "lookup", ...more }, options);
  return { ...home, registry, gate, person, ctx, fieldsOf, byKeys, read, add };
}

test("lookup fields on invoices and their lines", async (context) => {
  const cleanup = cleanupStack(context);
  const { registry, gate, ctx, options, fieldsOf, byKeys, read, add, person, ...home } = await invoicing(context, "apps-lookups", cleanup);
  const acme = await gate.create(ctx, "clients", { name: "Acme", email: "billing@acme.test", paid: 5000 });
  const invoice = await gate.create(ctx, "invoices", { number: "INV-1", client: acme.id });
  const loose = await gate.create(ctx, "invoices", { number: "INV-2" });
  await add("invoices", "client_email", { link: "client", field: "email" });
  await add("invoices", "client_paid", { link: "client", field: "paid" });
  await add("lines", "billing_email", { link: "invoice", field: "client_email" });
  const line = await gate.create(ctx, "lines", { item: "Chair", invoice: invoice.id });

  await context.test("a lookup shows the linked record's field as it is now, with no rule copying it", async () => {
    const before = await read("invoices", invoice.id);
    assert.deepEqual(
      { email: before.client_email, paid: before.client_paid, client: before.client },
      { email: "billing@acme.test", paid: 5000, client: { id: acme.id, label: "Acme", obsolete: false, missing: false } },
      "the client's values, and the link itself as it always read"
    );
    await gate.update(ctx, "clients", acme.id, { email: "accounts@acme.test" });
    assert.equal((await read("invoices", invoice.id)).client_email, "accounts@acme.test", "the client's change shows at once");
    const listed = await gate.read(ctx, "invoices", { sort: [{ field: (await fieldsOf("invoices")).find((field) => field.key === "number").id }] });
    const rows = await Promise.all(listed.records.map((record) => byKeys("invoices", record)));
    assert.deepEqual(rows.map((row) => [row.number, row.client_email]), [["INV-1", "accounts@acme.test"], ["INV-2", null]], "a list too; no client, nothing");
  });

  await context.test("a lookup of a lookup reads on through the next link", async () => {
    assert.equal((await read("lines", line.id)).billing_email, "accounts@acme.test");
  });

  await context.test("a lookup keeps no value: its column holds nothing", async () => {
    const lookupId = (await fieldsOf("invoices")).find((field) => field.key === "client_email").id;
    const rows = await home.knex("app_fields").where({ id: lookupId }).first("type", "options");
    assert.deepEqual(rows, { type: "lookup", options: { link: (await fieldsOf("invoices")).find((field) => field.key === "client").id, field: (await fieldsOf("clients")).find((field) => field.key === "email").id } }, "stored by ids, nothing else");
  });

  await context.test("nobody sets a lookup", async () => {
    await assert.rejects(gate.update(ctx, "invoices", loose.id, { client_email: "me@example.com" }), {
      code: "apps_field_lookup",
      message: "Client email is looked up from the record Client links to, so it can't be set: change that record."
    });
  });

  await context.test("a list can't be filtered or sorted by a lookup yet, and says why", async () => {
    const lookupId = (await fieldsOf("invoices")).find((field) => field.key === "client_email").id;
    const refusal = {
      code: "apps_lookup_unqueried",
      message: "Client email is looked up from the record Client links to as records are read, so Invoices can't be filtered or sorted by it yet: filter or sort by a field Invoices keeps, such as Client."
    };
    await assert.rejects(gate.read(ctx, "invoices", { sort: [{ field: lookupId }] }), refusal, "sorted");
    const where = { plan: { kind: "compare", field: { name: lookupId }, op: "=", value: "'x'" }, variables: {}, values: {} };
    await assert.rejects(gate.read(ctx, "invoices", { where }), refusal, "filtered");
  });

  // Totals, how often and a grand total run in the database too: filtered or grouped by a lookup, each is refused in
  // the same words as a list, never failing as a server error.
  await context.test("totals, how often and a grand total can't be filtered or grouped by a lookup either, and say why", async () => {
    const fields = await fieldsOf("invoices");
    const lookupId = fields.find((field) => field.key === "client_email").id;
    const numberId = fields.find((field) => field.key === "number").id;
    const where = { plan: { kind: "compare", field: { name: lookupId }, op: "=", value: "'x'" }, variables: {}, values: {} };
    const refusal = { statusCode: 400, code: "apps_lookup_unqueried" };
    await assert.rejects(gate.totalsListed(ctx, "invoices", { where, groupBy: numberId }), refusal, "totals filtered");
    await assert.rejects(gate.every(ctx, "invoices", { groupBy: lookupId, date: numberId }), refusal, "how often grouped");
    await assert.rejects(gate.every(ctx, "invoices", { where, groupBy: numberId, date: numberId }), refusal, "how often filtered");
    await assert.rejects(gate.grandTotal(ctx, "invoices", { where }), refusal, "grand total filtered");
  });

  await context.test("a lookup is refused unless it names a link of its table and a field the link's table has", async () => {
    const refused = async (table, key, more) => {
      const { code, message } = await add(table, key, more).catch((error) => error);
      return { code, message };
    };
    const invalid = (message) => ({ code: "apps_lookup_invalid", message: `A lookup ${message}` });
    assert.deepEqual(
      await refused("invoices", "a", { link: "number", field: "email" }),
      invalid('follows a link field of invoices ("link"), and invoices has no link field "number".'),
      "a link of its table"
    );
    assert.deepEqual(
      await refused("invoices", "b", { link: "client", field: "phone" }),
      invalid('shows a field of clients ("field"), and clients has no field "phone".'),
      "a field the link's table has"
    );
    assert.deepEqual(
      await refused("invoices", "c", { link: "client", field: "email", required: true }),
      { code: "apps_lookup_required", message: "A lookup can't be required: nobody fills it in." },
      "never required"
    );
    const newTable = await registry.createTable(person, { key: "notes", fields: [{ key: "n", type: "lookup", link: "x", field: "y" }] }, options).catch((error) => error);
    assert.deepEqual(
      { code: newTable.code, message: newTable.message },
      { code: "apps_lookup_new_table", message: "n: add a lookup once its table has the link it looks through." },
      "a new table: its links come with it"
    );
  });

  await context.test("a lookup that would come back to itself, or read through more than 3 links, is refused", async () => {
    await registry.createTable(person, { key: "people", fields: [{ key: "name", type: "text" }] }, options);
    await registry.addField(person, "people", { key: "manager", type: "link", target: "people" }, options);
    const { code, message } = await add("people", "boss", { link: "manager", field: "boss" }).catch((error) => error);
    assert.deepEqual({ code, message }, { code: "apps_lookup_invalid", message: "A lookup can't show itself: boss → boss." }, "through a link to its own table");
    // Fields already saved never change what they show, so a lookup can come back to itself only through its own table.
    await registry.createTable(person, { key: "notes", fields: [{ key: "text", type: "text" }, { key: "line", type: "link", target: "lines" }] }, options);
    await add("notes", "to_email", { link: "line", field: "billing_email" });
    await registry.createTable(person, { key: "tasks", fields: [{ key: "text", type: "text" }, { key: "note", type: "link", target: "notes" }] }, options);
    const far = await add("tasks", "email", { link: "note", field: "to_email" }).catch((error) => error);
    assert.deepEqual(
      { code: far.code, message: far.message },
      { code: "apps_lookup_invalid", message: "A lookup reads through at most 3 links: email → to_email → billing_email → client_email goes further." },
      "three links at most"
    );
  });

  await context.test("a lookup into a table the reader may not see is empty", async () => {
    await ownerMember(home);
    const kim = await addMember(home, cleanup, "Kim", "member");
    await registry.chooseAccess(person, "clients", { read: "managers", change: "managers" }, options);
    const asKim = { ...ctx, actor: { type: "person", id: kim, name: "Kim" }, person: kim };
    const seen = await read("invoices", invoice.id, asKim);
    assert.deepEqual([seen.client_email, seen.client_paid, seen.client.label], [null, null, null], "nothing of the client, as its link's label");
  });
});

test("reading 5 invoices with lookups and 300 sends the same statements", async (context) => {
  const { gate, ctx, knex, add, fieldsOf } = await invoicing(context, "apps-lookups-counts");
  await add("invoices", "client_email", { link: "client", field: "email" });
  await add("invoices", "client_name", { link: "client", field: "name" });
  /** `count` more clients, each with an invoice of its own, made a hundred at a time. */
  const made = async (from, count) => {
    for (let start = from; start < from + count; start += 100) {
      const size = Math.min(100, from + count - start);
      const clients = await gate.createMany(ctx, "clients", Array.from({ length: size }, (_, index) => ({ name: `C${start + index}`, email: `c${start + index}@example.com` })));
      await gate.createMany(ctx, "invoices", clients.map((client, index) => ({ number: `INV-${start + index}`, client: client.id })));
    }
  };
  const emailId = (await fieldsOf("invoices")).find((field) => field.key === "client_email").id;
  const page = { size: 200 };
  await made(0, 5);
  const few = await queriesDuring(knex, () => gate.read(ctx, "invoices", { page }));
  await made(5, 295);
  const many = await queriesDuring(knex, () => gate.read(ctx, "invoices", { page }));
  const listed = await gate.read(ctx, "invoices", { page });
  assert.equal(listed.records.length, 200, "a full page");
  assert.equal(listed.records.filter((record) => /^c\d+@example\.com$/u.test(record[emailId] ?? "")).length, 200, "each with its client's email");
  assert.equal(many, few);
  assert.equal(few, 3, "the page, its total and one read of the clients, which fills both lookups");
});
