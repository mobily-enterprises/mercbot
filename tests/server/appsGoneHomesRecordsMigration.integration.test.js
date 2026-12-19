import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import migration from "../../migrations/20270213120000_apps_gone_homes_records.cjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The record store's rows of homes deleted before D-314 took them, deleted once by a migration, in a schema of its own
// inside a transaction rolled back after: the record store's tables as they are (their columns and indexes), and the
// homes as ids, each with a deleted_at. A home's rows are under its tenant, `ws:<id>`, and its practice copies',
// `ws:<id>:p:<copy>`.

const TABLES = ["any_records", "any_links", "any_unique_keys", "any_resource_configs"];

/** Runs `work` on a schema of the test's own holding the record store's tables and the homes `homes`, rolled back after. */
async function beforeTheMigration(context, homes, work) {
  const knex = await connectTestDatabase();
  context.after(() => knex.destroy());
  const schema = `gone_homes_${randomBytes(4).toString("hex")}`;
  const trx = await knex.transaction();
  try {
    await trx.raw(`CREATE SCHEMA ${schema}`);
    await trx.raw(`SET LOCAL search_path TO ${schema}`);
    await trx.raw("CREATE TABLE workspaces (id bigint PRIMARY KEY, deleted_at timestamptz)");
    for (const table of [...TABLES, "any_field_configs"]) await trx.raw(`CREATE TABLE ${table} (LIKE public.${table} INCLUDING ALL)`);
    // A table's field slots go with its slot row, as in the record store.
    await trx.raw("ALTER TABLE any_field_configs ADD FOREIGN KEY (resource_config_id) REFERENCES any_resource_configs (id) ON DELETE CASCADE");
    if (homes.length) await trx("workspaces").insert(homes);
    await work(trx);
  } finally {
    await trx.rollback();
  }
}

/** A tenant's rows as a home's apps leave them: a table's slot and one field slot, a unique key, `records` records and a link. */
async function fill(trx, tenant, records = 2) {
  const [{ id }] = await trx("any_resource_configs").insert({ tenant_id: tenant, resource: "t-1", schema_json: "{}", relationships_json: "{}" }).returning("id");
  await trx("any_field_configs").insert({ resource_config_id: id, field_name: "f-1", slot_type: "string", slot_index: 1, slot_column: "indexed_string_1" });
  await trx("any_unique_keys").insert({ tenant_id: tenant, resource: "t-1", key_index: 1, field_name: "f-1", value_slot: "indexed_string_1" });
  await trx.batchInsert("any_records", Array.from({ length: records }, (_, index) => ({ tenant_id: tenant, resource: "t-1", logical_id: String(index + 1) })), 1000);
  await trx("any_links").insert({ tenant_id: tenant, relationship: "r", left_resource: "t-1", left_id: "1", right_resource: "t-1", right_id: "2" });
}

/** How many rows each of the record store's tables, and the field slots, hold for each of `tenants`. */
async function rowsOf(trx, tenants) {
  const rows = {};
  for (const tenant of tenants) {
    const counts = [];
    for (const table of TABLES) counts.push(Number((await trx(table).where({ tenant_id: tenant }).count("* as n").first()).n));
    const fields = await trx("any_field_configs as f").join("any_resource_configs as c", "c.id", "f.resource_config_id").where("c.tenant_id", tenant).count("* as n").first();
    rows[tenant] = [...counts, Number(fields.n)];
  }
  return rows;
}

test("the migration deletes a gone home's records, links, unique keys and slots, its practice copies' too", async (context) => {
  await beforeTheMigration(context, [], async (trx) => {
    const tenants = ["ws:7", "ws:7:p:c1", "ws:7:p:x_test"];
    for (const tenant of tenants) await fill(trx, tenant);

    await migration.up(trx);

    assert.deepEqual(await rowsOf(trx, tenants), { "ws:7": [0, 0, 0, 0, 0], "ws:7:p:c1": [0, 0, 0, 0, 0], "ws:7:p:x_test": [0, 0, 0, 0, 0] });
  });
});

test("the migration keeps the rows of a home that is there, beside a gone home whose id starts with its id or starts its id", async (context) => {
  // Home 1 is there and 10 is gone; home 2 is gone and 20 is there.
  await beforeTheMigration(context, [{ id: 1 }, { id: 20 }], async (trx) => {
    const tenants = ["ws:1", "ws:1:p:c", "ws:10", "ws:10:p:c", "ws:2", "ws:2:p:c", "ws:20", "ws:20:p:c"];
    for (const tenant of tenants) await fill(trx, tenant);

    await migration.up(trx);

    const kept = [2, 1, 1, 1, 1];
    const gone = [0, 0, 0, 0, 0];
    assert.deepEqual(await rowsOf(trx, tenants), {
      "ws:1": kept, "ws:1:p:c": kept, "ws:10": gone, "ws:10:p:c": gone, "ws:2": gone, "ws:2:p:c": gone, "ws:20": kept, "ws:20:p:c": kept
    });
  });
});

test("the migration keeps the rows of a home marked deleted whose row is kept", async (context) => {
  await beforeTheMigration(context, [{ id: 3, deleted_at: new Date("2026-11-01T00:00:00Z") }], async (trx) => {
    await fill(trx, "ws:3");
    await fill(trx, "ws:3:p:c");

    await migration.up(trx);

    assert.deepEqual(await rowsOf(trx, ["ws:3", "ws:3:p:c"]), { "ws:3": [2, 1, 1, 1, 1], "ws:3:p:c": [2, 1, 1, 1, 1] });
  });
});

test("the migration deletes a gone home's records 1000 a statement: one delete for 3 records, three for 2500", async (context) => {
  const deletes = [];
  for (const records of [3, 2500]) {
    await beforeTheMigration(context, [], async (trx) => {
      await fill(trx, "ws:7", records);
      let count = 0;
      const counted = (query) => {
        if (/^delete from "any_records"/iu.test(String(query?.sql || ""))) count += 1;
      };
      trx.on("query", counted);
      try {
        await migration.up(trx);
      } finally {
        trx.removeListener("query", counted);
      }
      assert.deepEqual((await rowsOf(trx, ["ws:7"]))["ws:7"], [0, 0, 0, 0, 0], `all ${records} records gone`);
      deletes.push(count);
    });
  }
  assert.deepEqual(deletes, [1, 3]);
});
