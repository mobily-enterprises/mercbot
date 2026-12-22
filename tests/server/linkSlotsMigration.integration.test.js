import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import migration from "../../migrations/20270207120000_links_in_indexed_slots.cjs";
import { appsHome, startAppsOnce } from "../support/appsHome.mjs";

// Links made before links were indexed (D-130, amended 2026-12-17) are moved into indexed slots by the migration: each
// test makes a home whose table holds a link in a plain slot, with values, as a database from before has it (the field
// made as text, so AnyAPI gives it a plain slot, then made a link, as the registry's rows of an old link are), and runs
// the migration's up on the file's own copy of the test database.

let shared;
before(async () => {
  shared = await startAppsOnce();
});
after(() => shared.stop());

const person = (home) => ({ type: "person", id: home.userId, name: "Pat" });

/** The slot AnyAPI keeps a field in, in `tenant`'s copy of its table. */
async function slotOf(knex, tenant, tableId, fieldId) {
  const row = await knex("any_field_configs as f")
    .join("any_resource_configs as r", "r.id", "f.resource_config_id")
    .where({ "r.tenant_id": tenant, "r.resource": tableId, "f.field_name": fieldId })
    .first("f.slot_column");
  return row.slot_column;
}

/** A tenant's values of a field, by record, read from the slot AnyAPI keeps it in. */
async function valuesOf(knex, tenant, tableId, fieldId) {
  const slot = await slotOf(knex, tenant, tableId, fieldId);
  const rows = await knex("any_records").where({ tenant_id: tenant, resource: tableId }).orderBy("logical_id").select("logical_id", slot);
  return rows.map((row) => [row.logical_id, row[slot]]);
}

/**
 * A home with a `people` table and a `deals` table whose `contact` is a link made before links were indexed: in a plain
 * slot, holding `values` (a person's record id each, or the given text). `links` more links are made as links are now,
 * in indexed slots. `practice` also makes a draft's practice copy of the tables, with one record of its own.
 */
async function homeWithOldLink(context, { unique = false, links = 0, values = ["ana", "ben"], practice = false } = {}) {
  const home = await appsHome(context, { shared, slug: "apps-link-slots" });
  const { registry, anyapi } = home.apps;
  const people = await registry.createTable(person(home), { key: "people", fields: [{ key: "name", type: "text" }] }, home.options);
  const more = Array.from({ length: links }, (_, at) => ({ key: `also_${at}`, type: "link", target: "people" }));
  const deals = await registry.createTable(person(home), {
    key: "deals",
    fields: [{ key: "title", type: "text" }, { key: "contact", type: "phone", ...(unique ? { unique: true } : {}) }, ...more]
  }, home.options);
  const contact = deals.fields.find((field) => field.key === "contact");
  const api = await anyapi.instanceFor(home.workspaceId);
  const nameId = people.fields.find((field) => field.key === "name").id;
  const ids = {};
  for (const name of ["ana", "ben"]) ids[name] = String((await api.resources[people.id].post({ data: { [nameId]: name } })).id);
  for (const value of values) await api.resources[deals.id].post({ data: { [contact.id]: ids[value] ?? value } });
  const tenant = `ws:${home.workspaceId}`;
  const copy = `ws:${home.workspaceId}:p:copy1`;
  if (practice) {
    const copied = await anyapi.practiceFor(home.workspaceId, "copy1", await registry.loadTables(home.options));
    await copied.resources[deals.id].post({ data: { [contact.id]: ids.ben } });
  }
  // The registry's rows of a link made before links were indexed; AnyAPI's are the text field's, a plain slot.
  await home.knex("app_fields").where({ id: contact.id }).update({ type: "link", options: { target: people.id, ...(unique ? { unique: true } : {}) } });
  anyapi.drop(home.workspaceId);
  assert.match(await slotOf(home.knex, tenant, deals.id, contact.id), /^string_\d+$/u, "made in a plain slot");
  return { home, people, deals, contact, ids, tenant, copy };
}

test("a link in a plain slot moves to an indexed one with its values, in the home and its practice copy", async (context) => {
  const { home, deals, contact, ids, tenant, copy } = await homeWithOldLink(context, { practice: true });
  const before = await valuesOf(home.knex, tenant, deals.id, contact.id);
  assert.deepEqual(before.map(([, value]) => value), [ids.ana, ids.ben]);
  await migration.up(home.knex);
  assert.match(await slotOf(home.knex, tenant, deals.id, contact.id), /^indexed_string_\d+$/u);
  assert.deepEqual(await valuesOf(home.knex, tenant, deals.id, contact.id), before, "every record keeps its value");
  assert.match(await slotOf(home.knex, copy, deals.id, contact.id), /^indexed_string_\d+$/u, "the practice copy's too");
  assert.deepEqual((await valuesOf(home.knex, copy, deals.id, contact.id)).map(([, value]) => value), [ids.ben]);
});

test("a personal table's owner in a plain slot moves to an indexed one with its values", async (context) => {
  const home = await appsHome(context, { shared, slug: "apps-owner-slots" });
  const notes = await home.apps.registry.createTable(person(home), { key: "notes", fields: [{ key: "boss", type: "person" }] }, home.options);
  const boss = notes.fields.find((field) => field.key === "boss");
  const api = await home.apps.anyapi.instanceFor(home.workspaceId);
  await api.resources[notes.id].post({ data: { [boss.id]: home.userId } });
  // An owner made before owners were indexed: a person field's plain slot, then the owner.
  await home.knex("app_fields").where({ id: boss.id }).update({ options: { owner: true } });
  home.apps.anyapi.drop(home.workspaceId);
  const tenant = `ws:${home.workspaceId}`;
  assert.match(await slotOf(home.knex, tenant, notes.id, boss.id), /^string_\d+$/u);
  await migration.up(home.knex);
  assert.match(await slotOf(home.knex, tenant, notes.id, boss.id), /^indexed_string_\d+$/u);
  assert.deepEqual((await valuesOf(home.knex, tenant, notes.id, boss.id)).map(([, value]) => value), [home.userId]);
});

test("a link already in an indexed slot, in another home, is left as it was", async (context) => {
  const home = await appsHome(context, { shared, slug: "apps-link-indexed" });
  await home.apps.registry.createTable(person(home), { key: "people", fields: [{ key: "name", type: "text" }] }, home.options);
  const deals = await home.apps.registry.createTable(person(home), { key: "deals", fields: [{ key: "contact", type: "link", target: "people" }] }, home.options);
  const contact = deals.fields.find((field) => field.key === "contact");
  const tenant = `ws:${home.workspaceId}`;
  const config = () => home.knex("any_resource_configs").where({ tenant_id: tenant, resource: deals.id }).first("schema_version", "schema_json");
  const slot = await slotOf(home.knex, tenant, deals.id, contact.id);
  const was = await config();
  await homeWithOldLink(context);
  await migration.up(home.knex);
  assert.equal(await slotOf(home.knex, tenant, deals.id, contact.id), slot);
  assert.deepEqual(await config(), was, "its table's record-store row unchanged");
});

test("a one-to-one link moved keeps its keys: the database refuses a second record linking the same person", async (context) => {
  const { home, deals, contact, ids } = await homeWithOldLink(context, { unique: true });
  await migration.up(home.knex);
  const slot = await slotOf(home.knex, `ws:${home.workspaceId}`, deals.id, contact.id);
  const mapped = await home.knex("any_unique_keys").where({ resource: deals.id, field_name: contact.id }).first("value_slot");
  assert.deepEqual(mapped, { value_slot: slot }, "its key reads the indexed slot");
  const api = await home.apps.anyapi.instanceFor(home.workspaceId);
  const write = (value) => api.resources[deals.id].post({ data: { [contact.id]: value } }).then(() => null, (error) => error.code);
  assert.equal(await write(ids.ana), "REST_API_UNIQUE_VIOLATION");
});

test("running the migration again changes nothing", async (context) => {
  const { home, deals, tenant } = await homeWithOldLink(context, { unique: true });
  await migration.up(home.knex);
  // The record store keeps no list of moved slots since json-rest-api 3.7.0 (b0662a28): a move empties the old slot.
  const state = async () => ({
    configs: await home.knex("any_resource_configs").where({ tenant_id: tenant, resource: deals.id }).select("schema_version", "schema_json", "definition_json"),
    fields: await home.knex("any_field_configs as f").join("any_resource_configs as r", "r.id", "f.resource_config_id").where({ "r.tenant_id": tenant, "r.resource": deals.id }).orderBy("f.field_name").select("f.field_name", "f.slot_column"),
    records: await home.knex("any_records").where({ tenant_id: tenant, resource: deals.id }).orderBy("logical_id").select("*"),
    keys: await home.knex("any_unique_keys").where({ tenant_id: tenant, resource: deals.id }).select("field_name", "value_slot")
  });
  const once = await state();
  await migration.up(home.knex);
  assert.deepEqual(await state(), once);
});

test("a link with no free indexed slot stops the migration, naming its home, table and field, after moving the others", async (context) => {
  const full = await homeWithOldLink(context, { links: 5 });
  const other = await homeWithOldLink(context);
  await assert.rejects(migration.up(full.home.knex), {
    message: `Links in indexed slots: 1 field could not move, so its home's apps can't be built until it does:\n` +
      `- home ${full.home.workspaceId}, table deals, field contact (${full.tenant}): Field '${full.deals.id}.${full.contact.id}' cannot move: no free indexed string slot is left; add them with ensureAnyApiSchema(knex, { indexedSlots: { string: count } })`
  });
  assert.match(await slotOf(full.home.knex, full.tenant, full.deals.id, full.contact.id), /^string_\d+$/u, "left where it was");
  assert.match(await slotOf(other.home.knex, other.tenant, other.deals.id, other.contact.id), /^indexed_string_\d+$/u, "the other home's moved");
});

test("a link holding a value longer than an indexed slot stops the migration, naming the record", async (context) => {
  const long = "x".repeat(256);
  const { home, deals, contact, tenant } = await homeWithOldLink(context, { values: ["ana", long] });
  const record = (await home.knex("any_records").where({ tenant_id: tenant, resource: deals.id }).orderBy("id", "desc").first("logical_id")).logical_id;
  await assert.rejects(migration.up(home.knex), {
    message: `Links in indexed slots: 1 field could not move, so its home's apps can't be built until it does:\n` +
      `- home ${home.workspaceId}, table deals, field contact (${tenant}): Field '${deals.id}.${contact.id}' cannot move: record '${record}' holds more than 255 characters, which indexed string slots cannot`
  });
  assert.match(await slotOf(home.knex, tenant, deals.id, contact.id), /^string_\d+$/u, "left where it was");
});
