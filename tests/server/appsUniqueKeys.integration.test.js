import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { appsHome, appsParts, startAppsOnce } from "../support/appsHome.mjs";

// A unique field is kept by the database (D-140, amended 2026-12-17): the record store's unique keys, which a trigger
// fills from the row, so a server whose cached tables don't yet know a field is unique, or a write that never asks the
// app, can't slip a second record with the value past. Each test makes its own home on the file's started features.

let shared;
before(async () => {
  shared = await startAppsOnce();
});
after(() => shared.stop());

const person = (home) => ({ type: "person", id: home.userId, name: "Pat" });
const taken = (label) => ({ code: "apps_value_unique_taken", message: `${label}: another record already has that, and each record's must be different.` });
/** A refusal as a person meets it: its code and the words they read. */
const refusal = async (work) => {
  const error = await work.then(() => null, (caught) => caught);
  assert.ok(error, "refused");
  return { code: error.code, message: error.message };
};

/** A new home with one table, and the table's fields by key. */
async function homeWith(context, table) {
  const home = await appsHome(context, { shared, slug: "apps-unique" });
  const made = await home.apps.registry.createTable(person(home), table, home.options);
  const field = (key) => made.fields.find((entry) => entry.key === key);
  return { home, table: made, field };
}

/** The table's live records holding `value` in a field, read in the database. */
async function liveHolding(home, table, field, value) {
  const api = await home.apps.anyapi.instanceFor(home.workspaceId);
  const { data } = await api.resources[table.id].query({ queryParams: { page: { size: 10 } } }, {});
  return data.filter((row) => String(row[field.id]).toLowerCase() === String(value).toLowerCase()).length;
}

/** A write straight to the record store, past every check of the app's: the database's refusal, or null. */
async function storeRefusal(home, table, data) {
  const api = await home.apps.anyapi.instanceFor(home.workspaceId);
  const error = await api.resources[table.id].post({ data }).then(() => null, (caught) => caught);
  return error ? { code: error.code, field: error.details?.field } : null;
}

test("a second save of a unique value on a server whose tables don't know the field is unique yet is refused, in the field's words", async (context) => {
  const { home, table, field } = await homeWith(context, { key: "codes", fields: [{ key: "code", type: "text" }] });
  const other = appsParts(home, { context });
  await other.registry.loadTables(home.options); // the other server's tables, from before the field is unique
  await home.apps.registry.changeChecks(person(home), field("code").id, { unique: true }, home.options);
  const ctx = { options: home.options, actor: person(home), via: { kind: "data" } };
  await other.gate.create(ctx, "codes", { code: "AB-1" });
  assert.deepEqual(await refusal(other.gate.create(ctx, "codes", { code: "ab-1" })), taken("Code"));
  assert.equal(await liveHolding(home, table, field("code"), "ab-1"), 1);
});

test("making a field unique fills every live record's key, and is refused naming the value while two share one", async (context) => {
  const { home, table, field } = await homeWith(context, { key: "badges", fields: [{ key: "badge", type: "text" }] });
  const ctx = home.ctx(person(home));
  const gold = await home.apps.gate.create(ctx, "badges", { badge: "Gold" });
  await home.apps.gate.create(ctx, "badges", { badge: "gold" });
  assert.deepEqual(await refusal(home.apps.registry.changeChecks(person(home), field("badge").id, { unique: true }, home.options)),
    { code: "apps_field_unique_shared", message: "badge can't be unique yet: 2 records have \"Gold\". Change them first." });
  const keys = () => home.knex("any_unique_keys").where({ resource: table.id }).count({ count: "*" }).first();
  assert.equal(Number((await keys()).count), 0, "no key left behind");
  await home.apps.gate.update(ctx, "badges", gold.id, { badge: "Silver" });
  await home.apps.registry.changeChecks(person(home), field("badge").id, { unique: true }, home.options);
  const filled = await home.knex("any_records").where({ resource: table.id }).whereNotNull("unique_key_1").count({ count: "*" }).first();
  assert.equal(Number(filled.count), 2, "each record's key");
});

test("a field no longer unique frees its key: a server that still thinks it unique saves the value again", async (context) => {
  const { home, table, field } = await homeWith(context, { key: "tags", fields: [{ key: "label", type: "text", unique: true }] });
  const other = appsParts(home, { context });
  await other.registry.loadTables(home.options); // the other server's tables, from while the field is unique
  const ctx = { options: home.options, actor: person(home), via: { kind: "data" } };
  await other.gate.create(ctx, "tags", { label: "Red" });
  await home.apps.registry.changeChecks(person(home), field("label").id, { unique: null }, home.options);
  await other.gate.create(ctx, "tags", { label: "Red" });
  assert.equal(await liveHolding(home, table, field("label"), "red"), 2);
});

test("the database compares a unique text without case", async (context) => {
  const { home, table, field } = await homeWith(context, { key: "people", fields: [{ key: "email", type: "email", unique: true }] });
  assert.equal(await storeRefusal(home, table, { [field("email").id]: "ann@example.com" }), null);
  assert.deepEqual(await storeRefusal(home, table, { [field("email").id]: "ANN@Example.com" }), { code: "REST_API_UNIQUE_VIOLATION", field: field("email").id });
});

test("the database compares a unique phone and number as stored", async (context) => {
  const { home, table, field } = await homeWith(context, { key: "lines", fields: [{ key: "phone", type: "phone", unique: true }, { key: "seat", type: "number", unique: true }] });
  assert.equal(await storeRefusal(home, table, { [field("phone").id]: "+61 400", [field("seat").id]: 7 }), null);
  assert.deepEqual(await storeRefusal(home, table, { [field("seat").id]: 7 }), { code: "REST_API_UNIQUE_VIOLATION", field: field("seat").id });
  assert.deepEqual(await storeRefusal(home, table, { [field("phone").id]: "+61 400" }), { code: "REST_API_UNIQUE_VIOLATION", field: field("phone").id });
});

test("an empty unique value is held by any number of records", async (context) => {
  const { home, table, field } = await homeWith(context, { key: "cards", fields: [{ key: "name", type: "text" }, { key: "code", type: "text", unique: true }] });
  const ctx = home.ctx(person(home));
  for (const name of ["one", "two"]) await home.apps.gate.create(ctx, "cards", { name });
  for (const name of ["three", "four"]) assert.equal(await storeRefusal(home, table, { [field("name").id]: name, [field("code").id]: "" }), null);
  assert.equal((await home.apps.gate.count(ctx, "cards")), 4);
});

test("a put-away record's unique value is free for another record, and refused when it comes back", async (context) => {
  const { home } = await homeWith(context, { key: "rooms", fields: [{ key: "name", type: "text", unique: true }] });
  const ctx = home.ctx(person(home));
  const first = await home.apps.gate.create(ctx, "rooms", { name: "Blue" });
  await home.apps.gate.markObsolete(ctx, "rooms", first.id);
  await home.apps.gate.create(ctx, "rooms", { name: "blue" });
  assert.deepEqual(await refusal(home.apps.gate.restore(ctx, "rooms", first.id)), taken("Name"));
});

test("on a personal table a unique value is each person's own", async (context) => {
  const { home, table, field } = await homeWith(context, { key: "pets", personal: true, fields: [{ key: "name", type: "text", unique: true }] });
  const whose = table.fields.find((entry) => entry.options?.owner === true);
  assert.equal(await storeRefusal(home, table, { [whose.id]: "1", [field("name").id]: "Rex" }), null);
  assert.equal(await storeRefusal(home, table, { [whose.id]: "2", [field("name").id]: "Rex" }), null);
  assert.deepEqual(await storeRefusal(home, table, { [whose.id]: "1", [field("name").id]: "REX" }), { code: "REST_API_UNIQUE_VIOLATION", field: field("name").id });
});

test("a table takes at most 5 unique fields: a sixth is refused in plain words", async (context) => {
  const five = ["a", "b", "c", "d", "e"].map((key) => ({ key, type: "text", unique: true }));
  const { home, field } = await homeWith(context, { key: "many", fields: [...five, { key: "f", type: "text" }] });
  const sixth = { code: "apps_field_unique_too_many", message: "A table can have at most 5 unique fields (one-to-one links included), and many would have 6." };
  assert.deepEqual(await refusal(home.apps.registry.addField(person(home), "many", { key: "g", type: "text", unique: true }, home.options)), sixth);
  assert.deepEqual(await refusal(home.apps.registry.changeChecks(person(home), field("f").id, { unique: true }, home.options)), sixth);
});
