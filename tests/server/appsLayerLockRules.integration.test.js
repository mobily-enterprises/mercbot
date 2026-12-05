import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";

// The layers' locks (D-252) hold for what a change writes once the table's rules have run: an app's rule on saving that
// fills in a field the contacts layer keeps, on a contact of a linked address book, is refused as the person's own change
// of it would be, by a single change as by a change of many; on the home's own contact the rule's value is saved.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const catalog = (key) => JSON.parse(readFileSync(new URL(`../../packages/apps/catalog/${key}.json`, import.meta.url), "utf8"));
const only = (key, keys) => catalog(key).fields.filter((field) => keys.includes(field.key));
const LOCKED = { statusCode: 409, code: "apps_layer_locked", message: "This contact comes from Google Contacts: change it there, and it changes here." };

/** An app's rule on saving a contact: its name, filled in on every change. */
function nameRule(_ctx, table, action, values) {
  if (table.key !== "contacts" || action !== "update") return values;
  return { ...values, [table.fields.find((field) => field.key === "name").id]: "Named by a rule" };
}

test("an app's rule filling in a field the layer keeps is refused on a linked contact, single or many, and saved on the home's own", async (context) => {
  const home = await appsHome(context, { slug: "apps-layer-lock-rules" });
  const { registry, gate } = appsParts(home, { beforeSave: async (...args) => nameRule(...args) });
  const owner = { type: "person", id: String(home.userId), name: "Pat" };
  await registry.createTable(owner, { key: "contacts", fields: only("contacts", ["name", "phone", "notes"]) }, home.options);
  await registry.createTable(owner, { key: "address_books", fields: only("address_books", ["name", "provider"]) }, home.options);
  await registry.createTable(owner, { key: "contact_sources", fields: only("contact_sources", ["contact", "address_book", "external_id"]) }, home.options);
  const ctx = home.ctx(owner);
  // A linked book and its contact's link, made as the layer, whose alone they are (D-252).
  const book = await gate.create({ ...ctx, layer: true }, "address_books", { name: "My Contacts", provider: "Google" });
  const synced = await gate.create(ctx, "contacts", { name: "Ann" });
  const ours = await gate.create(ctx, "contacts", { name: "Bo" });
  await gate.create({ ...ctx, layer: true }, "contact_sources", { contact: synced.id, address_book: book.id, external_id: "people/c1" });

  await assert.rejects(gate.update(ctx, "contacts", synced.id, { notes: "Met at the fair" }), LOCKED);
  await assert.rejects(gate.updateMany(ctx, "contacts", [{ id: synced.id, values: { notes: "Met at the fair" } }]), LOCKED);
  const tables = await registry.loadTables(home.options);
  const fieldId = (key) => tables.find((table) => table.key === "contacts").fields.find((field) => field.key === key).id;
  const kept = await gate.get(ctx, "contacts", synced.id);
  assert.deepEqual([kept[fieldId("name")], kept[fieldId("notes")]], ["Ann", null], "nothing of the refused change is saved");

  const changed = await gate.update(ctx, "contacts", ours.id, { notes: "Neighbour" });
  assert.deepEqual([changed[fieldId("name")], changed[fieldId("notes")]], ["Named by a rule", "Neighbour"]);
});

test("a field a layer keeps takes no new checks, which would refuse what its provider sends, and a home's own field does", async (context) => {
  const home = await appsHome(context, { slug: "apps-layer-kept-checks" });
  const { registry } = appsParts(home);
  const owner = { type: "person", id: String(home.userId), name: "Pat" };
  await registry.createTable(owner, { key: "contacts", fields: only("contacts", ["name", "phone", "notes"]) }, home.options);
  const fields = (await registry.loadTables(home.options)).find((table) => table.key === "contacts").fields;
  const field = (key) => fields.find((each) => each.key === key);
  const KEPT = { statusCode: 409, code: "apps_field_layer_kept", message: "Name is kept by the contacts layer, so it takes no checks of its own." };
  await assert.rejects(registry.changeChecks(owner, field("name").id, { pattern: "^[A-Z]" }, home.options), KEPT);
  await assert.rejects(registry.changeChecks(owner, field("phone").id, { unique: true }, home.options), { ...KEPT, message: "Phone is kept by the contacts layer, so it takes no checks of its own." });
  const notes = await registry.changeChecks(owner, field("notes").id, { required: true }, home.options);
  assert.equal(notes.options.required, true, "a field the layer doesn't keep takes its checks");
});
