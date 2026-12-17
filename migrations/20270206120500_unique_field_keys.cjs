/**
 * Unique app fields kept by the database (D-140, amended 2026-12-17). The record store (json-rest-api 3.5) keeps a field
 * declared unique in a key column of any_records, `unique_key_1` to `unique_key_5`, each with a unique index on
 * (tenant_id, resource, unique_key_N): a trigger fills them from the row and the field's mapping in any_unique_keys, so
 * every writer keeps them, whatever it knows of the field. This adds the columns, their indexes (built CONCURRENTLY, so
 * records keep being written), the mapping table and the trigger, as the record store's own schema set-up makes them
 * (`ensureAnyApiSchema`, which Mercbot never runs at start-up), written out here so this migration never changes.
 *
 * Then every field already unique gets its keys, in each home and in each draft's practice copy of its table: compared
 * as a save compared it (text, email and web address without case; an empty value never; a put-away record's never;
 * each person's own on a personal table), under the lock on the table's record-store row that writes of the table wait
 * for, one field at a time in a transaction of its own, its records' keys written 1,000 at a time. A field whose live
 * records already share a value gets no key: in a home it stops being unique (its `unique` check goes), so nothing
 * claims a rule the database doesn't keep, and the warning names the home, table, field and value; making it unique again
 * names the value too, until the records differ. A table has at most 5 unique fields (the record store's key columns):
 * past them, by position, a field stops being unique the same way. Running it again changes nothing.
 *
 * Only adds (expand): columns, indexes, a table, a trigger, rows, and the `unique` check taken off the fields above.
 * @param {import('knex').Knex} knex
 */
const KEYS = [1, 2, 3, 4, 5];
const BATCH = 1000;
const TABLES_AT_ONCE = 200;
const OBSOLETE = "obsolete_at";
// Unique values that compare without case (shared/fieldChecks.js CASELESS_TYPES).
const CASELESS = new Set(["text", "email", "url"]);

const FUNCTION_SQL = `create or replace function any_records_unique_keys() returns trigger language plpgsql as $jra$
DECLARE
  m record;
  doc jsonb;
  v text;
  s text;
  part text;
BEGIN
  PERFORM 1 FROM any_resource_configs WHERE tenant_id = NEW.tenant_id AND resource = NEW.resource FOR KEY SHARE;
  NEW.unique_key_1 := NULL;
  NEW.unique_key_2 := NULL;
  NEW.unique_key_3 := NULL;
  NEW.unique_key_4 := NULL;
  NEW.unique_key_5 := NULL;
  FOR m IN SELECT * FROM any_unique_keys WHERE tenant_id = NEW.tenant_id AND resource = NEW.resource LOOP
    doc := coalesce(doc, to_jsonb(NEW));
    v := nullif(doc ->> m.value_slot, '');
    IF v IS NOT NULL AND m.live_slot IS NOT NULL AND doc ->> m.live_slot IS NOT NULL THEN v := NULL; END IF;
    IF v IS NOT NULL THEN
      IF m.ignore_case THEN v := lower(v); END IF;
      s := '';
      IF m.scope_slot_1 IS NOT NULL THEN
        part := doc ->> m.scope_slot_1;
        s := s || coalesce(length(part) || ':' || part, '~') || chr(31);
      END IF;
      IF m.scope_slot_2 IS NOT NULL THEN
        part := doc ->> m.scope_slot_2;
        s := s || coalesce(length(part) || ':' || part, '~') || chr(31);
      END IF;
      IF m.scope_slot_3 IS NOT NULL THEN
        part := doc ->> m.scope_slot_3;
        s := s || coalesce(length(part) || ':' || part, '~') || chr(31);
      END IF;
      v := encode(sha256(convert_to(s || chr(30) || v, 'UTF8')), 'hex');
    END IF;
    CASE m.key_index
      WHEN 1 THEN NEW.unique_key_1 := v;
      WHEN 2 THEN NEW.unique_key_2 := v;
      WHEN 3 THEN NEW.unique_key_3 := v;
      WHEN 4 THEN NEW.unique_key_4 := v;
      WHEN 5 THEN NEW.unique_key_5 := v;
      ELSE NULL;
    END CASE;
  END LOOP;
  RETURN NEW;
END
$jra$`;

const TRIGGER_SQL = "create or replace trigger any_records_unique_keys before insert or update on any_records for each row execute function any_records_unique_keys()";

/** The columns, the mapping table, the indexes and the trigger. */
async function addKeys(knex) {
  await knex.raw(`alter table any_records ${KEYS.map((index) => `add column if not exists unique_key_${index} varchar(64)`).join(", ")}`);
  if (!(await knex.schema.hasTable("any_unique_keys"))) {
    await knex.schema.createTable("any_unique_keys", (table) => {
      table.increments("id").primary();
      table.string("tenant_id").notNullable();
      table.string("resource").notNullable();
      table.integer("key_index").notNullable();
      table.string("field_name").notNullable();
      table.string("value_slot", 64).notNullable();
      table.boolean("ignore_case").notNullable().defaultTo(false);
      for (const index of [1, 2, 3]) table.string(`scope_slot_${index}`, 64);
      table.string("live_slot", 64);
      table.unique(["tenant_id", "resource", "key_index"], "any_unique_keys_resource_key_unique");
      table.unique(["tenant_id", "resource", "field_name"], "any_unique_keys_resource_field_unique");
    });
  }
  for (const index of KEYS) {
    const name = `any_records_unique_key_${index}`;
    // A concurrent build that was interrupted leaves an invalid index, built again here.
    const [invalid] = (await knex.raw("select 1 from pg_index i join pg_class c on c.oid = i.indexrelid where c.relname = ? and not i.indisvalid", [name])).rows;
    if (invalid) await knex.raw(`drop index concurrently if exists ${name}`);
    await knex.raw(`create unique index concurrently if not exists ${name} on any_records (tenant_id, resource, unique_key_${index})`);
  }
  await knex.raw(FUNCTION_SQL);
  await knex.raw(TRIGGER_SQL);
}

/** One value two live records of a table's copy share in `slots.value`, compared as the key compares it; else null. */
async function sharedValue(trx, config, slots, ignoreCase) {
  const compared = ignoreCase ? trx.raw("lower(??::text)", [slots.value]) : trx.raw("??::text", [slots.value]);
  const query = trx("any_records")
    .where({ tenant_id: config.tenant_id, resource: config.resource })
    .whereNotNull(slots.value)
    .whereRaw("??::text <> ''", [slots.value])
    .select(trx.raw("min(??::text) as value", [slots.value]))
    .groupBy(compared)
    .havingRaw("count(*) > 1")
    .first();
  if (slots.live) query.whereNull(slots.live);
  if (slots.scope) query.groupBy(slots.scope);
  return (await query)?.value ?? null;
}

/**
 * A field's keys in one copy of its table (`config`, its record-store row): "kept" when it has them already, "filled",
 * "no slot" for a field never stored there, "full" when the copy's 5 keys are taken, or { shared } with a value two live
 * records share, leaving it without keys.
 */
async function fillField(knex, config, field, owner) {
  try {
    return await knex.transaction(async (trx) => {
      // Writes of the table take this row's key share lock (the trigger), so none gets in while its keys are filled.
      await trx("any_resource_configs").where({ id: config.id }).forUpdate().first("id");
      const mapped = { tenant_id: config.tenant_id, resource: config.resource };
      if (await trx("any_unique_keys").where({ ...mapped, field_name: field.id }).first("id")) return "kept";
      const names = [field.id, OBSOLETE, owner?.id].filter(Boolean);
      const rows = await trx("any_field_configs").where({ resource_config_id: config.id }).whereIn("field_name", names).select("field_name", "slot_column");
      const slotOf = new Map(rows.map((row) => [row.field_name, row.slot_column]));
      const slots = { value: slotOf.get(field.id), live: slotOf.get(OBSOLETE) ?? null, scope: owner ? (slotOf.get(owner.id) ?? null) : null };
      if (!slots.value) return "no slot";
      const ignoreCase = CASELESS.has(field.type);
      const value = await sharedValue(trx, config, slots, ignoreCase);
      if (value !== null) return { shared: value };
      const taken = new Set((await trx("any_unique_keys").where(mapped).pluck("key_index")).map(Number));
      const keyIndex = KEYS.find((index) => !taken.has(index));
      if (!keyIndex) return "full";
      await trx("any_unique_keys").insert({
        ...mapped,
        key_index: keyIndex,
        field_name: field.id,
        value_slot: slots.value,
        ignore_case: ignoreCase,
        scope_slot_1: slots.scope,
        scope_slot_2: null,
        scope_slot_3: null,
        live_slot: slots.live
      });
      // The trigger works each record's keys out again as it's written.
      for (let after = 0; ;) {
        const ids = await trx("any_records").where(mapped).where("id", ">", after).whereNotNull(slots.value).orderBy("id").limit(BATCH).pluck("id");
        if (!ids.length) break;
        await trx("any_records").whereIn("id", ids).update({ [`unique_key_${keyIndex}`]: null });
        after = ids.at(-1);
      }
      return "filled";
    });
  } catch (error) {
    // Two records the comparison above told apart that the key doesn't: no key, as for a shared value.
    if (error?.code === "23505" && /^any_records_unique_key_\d$/u.test(String(error.constraint ?? ""))) return { shared: null };
    throw error;
  }
}

/** A field no longer unique, with the warning that says why. */
async function stopUnique(knex, table, field, why) {
  await knex("app_fields").where({ id: field.id }).update({ options: knex.raw("options - 'unique'"), updated_at: knex.fn.now() });
  console.warn(`Unique field keys: home ${table.workspace_id}, table ${table.key}, field ${field.key} is no longer unique: ${why}`);
}

/** Every unique field's keys, a table at a time. */
async function fillKeys(knex) {
  const counted = { filled: 0, stopped: 0, practice: 0 };
  for (let after = ""; ;) {
    const tableIds = await knex("app_fields")
      .whereNull("obsolete_at")
      .whereRaw("(options ->> 'unique') = 'true'")
      .where("table_id", ">", after)
      .distinct("table_id")
      .orderBy("table_id")
      .limit(TABLES_AT_ONCE)
      .pluck("table_id");
    if (!tableIds.length) break;
    after = tableIds.at(-1);
    const tables = await knex("app_tables").whereIn("id", tableIds).select("id", "key", "workspace_id");
    const fields = await knex("app_fields")
      .whereIn("table_id", tableIds)
      .whereNull("obsolete_at")
      .whereRaw("((options ->> 'unique') = 'true' or (options ->> 'owner') = 'true')")
      .orderBy(["table_id", "position", "id"])
      .select("id", "table_id", "key", "type", "options");
    const configs = await knex("any_resource_configs").whereIn("resource", tableIds).select("id", "tenant_id", "resource");
    for (const table of tables) {
      const own = fields.filter((field) => field.table_id === table.id);
      const owner = own.find((field) => field.options?.owner === true) ?? null;
      const unique = own.filter((field) => field.options?.unique === true);
      for (const field of unique.slice(KEYS.length)) {
        await stopUnique(knex, table, field, `a table keeps at most ${KEYS.length} unique fields.`);
        counted.stopped += 1;
      }
      // The home's own records first: a field that stops being unique there has no keys in its practice copies either.
      const home = `ws:${table.workspace_id}`;
      const copies = configs.filter((config) => config.resource === table.id).sort((a, b) => Number(b.tenant_id === home) - Number(a.tenant_id === home));
      for (const field of unique.slice(0, KEYS.length)) {
        for (const config of copies) {
          const outcome = await fillField(knex, config, field, owner);
          if (outcome === "filled") counted.filled += 1;
          if (typeof outcome !== "object") continue;
          const shown = outcome.shared === null ? "a value" : `"${outcome.shared}"`;
          if (config.tenant_id !== home) {
            counted.practice += 1;
            console.warn(`Unique field keys: home ${table.workspace_id}, table ${table.key}, field ${field.key}: a draft's practice copy (${config.tenant_id}) has ${shown} on more than one live record, so it has no keys there; resetting the practice data mends it.`);
            continue;
          }
          await stopUnique(knex, table, field, `${shown} is on more than one live record; it can be made unique again once they differ.`);
          counted.stopped += 1;
          break;
        }
      }
    }
  }
  if (counted.filled || counted.stopped || counted.practice) {
    process.stdout.write(`Unique field keys: ${counted.filled} filled, ${counted.stopped} fields no longer unique, ${counted.practice} practice copies left without keys.\n`);
  }
}

exports.up = async function up(knex) {
  await addKeys(knex);
  await fillKeys(knex);
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("drop trigger if exists any_records_unique_keys on any_records");
  await knex.raw("drop function if exists any_records_unique_keys()");
  await knex.schema.dropTableIfExists("any_unique_keys");
  for (const index of KEYS) await knex.raw(`drop index concurrently if exists any_records_unique_key_${index}`);
  await knex.raw(`alter table any_records ${KEYS.map((index) => `drop column if exists unique_key_${index}`).join(", ")}`);
};

// CREATE INDEX CONCURRENTLY can't run inside a transaction, and each field's keys are filled in a transaction of their own.
exports.config = { transaction: false };
