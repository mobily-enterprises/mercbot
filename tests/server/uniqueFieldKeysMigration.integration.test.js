import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import migration from "../../migrations/20270206120500_unique_field_keys.cjs";
import { appsHome, startAppsOnce } from "../support/appsHome.mjs";

// The fields already unique before the database kept them (D-140, amended 2026-12-17) get their keys from the migration:
// each test makes a home whose field is unique with its keys taken away, as a database from before has it, and runs
// the migration's up on the file's own copy of the test database.

let shared;
before(async () => {
  shared = await startAppsOnce();
});
after(() => shared.stop());

/** A home with a table whose `code` field is unique, its keys taken away as before the migration. */
async function keysTakenAway(context, key) {
  const home = await appsHome(context, { shared, slug: "apps-unique-keys" });
  const person = { type: "person", id: home.userId, name: "Pat" };
  const table = await home.apps.registry.createTable(person, { key, fields: [{ key: "code", type: "text", unique: true }] }, home.options);
  const code = table.fields.find((field) => field.key === "code");
  await home.knex("any_unique_keys").where({ resource: table.id }).del();
  const api = await home.apps.anyapi.instanceFor(home.workspaceId);
  const write = (value) => api.resources[table.id].post({ data: { [code.id]: value } }).then(() => null, (error) => error.code);
  return { home, table, code, write };
}

test("a field unique before its keys existed gets them, and the database then refuses a value in another case", async (context) => {
  const { home, table, code, write } = await keysTakenAway(context, "badges");
  assert.equal(await write("Gold"), null);
  await migration.up(home.knex);
  const mapped = await home.knex("any_unique_keys").where({ resource: table.id }).first("field_name", "ignore_case");
  assert.deepEqual(mapped, { field_name: code.id, ignore_case: true });
  assert.equal(await write("GOLD"), "REST_API_UNIQUE_VIOLATION");
});

test("a field whose live records already share a value gets no keys and stops being unique, with a warning naming it", async (context) => {
  const { home, table, code, write } = await keysTakenAway(context, "medals");
  assert.equal(await write("Gold"), null);
  assert.equal(await write("gold"), null);
  const warned = context.mock.method(console, "warn", () => {});
  await migration.up(home.knex);
  assert.equal(await home.knex("any_unique_keys").where({ resource: table.id }).first("id"), undefined, "no keys");
  assert.equal((await home.knex("app_fields").where({ id: code.id }).first("options")).options.unique, undefined, "no longer unique");
  const mine = warned.mock.calls.map((call) => call.arguments[0]).filter((text) => text.includes("table medals"));
  assert.deepEqual(mine, [`Unique field keys: home ${home.workspaceId}, table medals, field code is no longer unique: "Gold" is on more than one live record; it can be made unique again once they differ.`]);
});
