/**
 * Links in indexed slots (D-130, amended 2026-12-17). Mercbot declares every link, and a personal table's owner, `indexed`
 * (anyapi.js `fieldStorage`), and the record store (json-rest-api 3.5 on) refuses to declare a stored field indexed while
 * it sits in a plain slot (rule `indexed_change`), so a home with a link made before links were indexed can't build its
 * apps. The record store moves such a field itself (`moveAnyApiFieldSlot`, json-rest-api 3.6): this first runs its schema
 * set-up again (`ensureAnyApiSchema`, which Mercbot never runs at start-up), for the table of moved slots and the trigger
 * that refuses writes to one, with Mercbot's slot counts, so it adds no slot. Then every field Mercbot declares indexed
 * (a link, an owner, a person field keyed `whose`; removed ones too, which are declared as well) that the record store
 * keeps in a plain slot is moved into an indexed one, in the home and in each draft's practice copy of its table: its
 * values copied, its unique keys reading the new slot, in a transaction of its own. A field already indexed is left as
 * it is, so running it again changes nothing.
 *
 * A field the record store refuses to move (no free indexed text slot in its table, or a value longer than 255
 * characters) is left where it is, and once every other field has moved the migration fails, naming each one's home,
 * table and field and the record store's reason: its home's apps can't be built until it moves, and nothing here works
 * around that.
 *
 * Only adds (expand): a table, a trigger, and fields' values copied into free slots; the old slots keep theirs.
 * @param {import('knex').Knex} knex
 */
// The record store's slot counts as Mercbot's baseline made them (packages/apps/src/server/schema.js), written out here
// so this migration never changes.
const SLOTS = { string: 60, number: 30, boolean: 20, date: 20, json: 10, belongsTo: 15 };
const INDEXED_SLOTS = { string: 5, number: 3, date: 2 };
const OWNER_KEY = "whose";

/** The rule a record-store refusal names, found anywhere in the error's causes, or null. */
function refusalRule(error) {
  for (let current = error, depth = 0; current && typeof current === "object" && depth < 10; current = current.cause, depth += 1) {
    const rule = current.details?.violations?.find((violation) => violation?.rule)?.rule;
    if (rule) return { rule, message: current.message };
  }
  return null;
}

/** Every field Mercbot declares indexed that the record store keeps in a plain slot, in each copy of its table. */
function plainSlotFields(knex) {
  return knex("app_fields as f")
    .join("app_tables as t", "t.id", "f.table_id")
    .join("any_resource_configs as r", "r.resource", "f.table_id")
    .join("any_field_configs as c", (on) => on.on("c.resource_config_id", "r.id").andOn("c.field_name", "f.id"))
    .whereRaw("(r.tenant_id = 'ws:' || t.workspace_id or r.tenant_id like 'ws:' || t.workspace_id || ':p:%')")
    .whereRaw("left(c.slot_column, 8) <> 'indexed_'")
    .whereNot("c.slot_type", "belongsTo")
    .where((declared) => declared
      .where("f.type", "link")
      .orWhereRaw("(f.options ->> 'owner') = 'true'")
      .orWhere((owner) => owner.where({ "f.type": "person", "f.key": OWNER_KEY })))
    .orderBy(["t.workspace_id", "r.tenant_id", "t.key", "f.key"])
    .select("r.tenant_id as tenant", "f.table_id as resource", "f.id as field", "f.key as fieldKey", "t.key as tableKey", "t.workspace_id as workspaceId");
}

exports.up = async function up(knex) {
  const { ensureAnyApiSchema, moveAnyApiFieldSlot } = await import("@jskit-ai/resource-runtime/server/anyapi");
  await ensureAnyApiSchema(knex, { slots: SLOTS, indexedSlots: INDEXED_SLOTS });
  let moved = 0;
  const refused = [];
  for (const found of await plainSlotFields(knex)) {
    try {
      await moveAnyApiFieldSlot(knex, { tenant: found.tenant, resource: found.resource, field: found.field, indexed: true });
      moved += 1;
    } catch (error) {
      const refusal = refusalRule(error);
      if (refusal?.rule !== "slot_move") throw error;
      refused.push(`- home ${found.workspaceId}, table ${found.tableKey}, field ${found.fieldKey} (${found.tenant}): ${refusal.message}`);
    }
  }
  if (moved) process.stdout.write(`Links in indexed slots: ${moved === 1 ? "1 field" : `${moved} fields`} moved.\n`);
  if (refused.length) {
    const which = refused.length === 1 ? "1 field could not move, so its home's apps can't be built until it does" : `${refused.length} fields could not move, so their homes' apps can't be built until they do`;
    throw new Error(`Links in indexed slots: ${which}:\n${refused.join("\n")}`);
  }
};

// A link moved back to a plain slot couldn't be declared again (D-130): the moves stay.
exports.down = async function down() {};

// Each field moves in a transaction of its own, and the schema set-up builds any missing index CONCURRENTLY.
exports.config = { transaction: false };
