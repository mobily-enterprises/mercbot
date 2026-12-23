// readable-check: allow no-direct-knex - infrastructure: AnyAPI keeps each home's runtime tables (the ones people define while the app runs, which no table resource describes) on the app's Knex
// readable-check: allow no-transaction-reader - infrastructure: a draft's practice copy (D-71) is written and cleared in the transaction that holds its app_practices row, and a field's shared values are read in the registry's transaction that makes it unique, which AnyAPI takes as its own Knex transaction
import { randomUUID } from "node:crypto";
import { AnyapiRegistry, JsonRestApi, RestApiAnyapiKnexPlugin, RestApiPlugin, RowPolicyPlugin } from "@jskit-ai/resource-runtime/server/anyapi";
import { PAGE_MAX, isCalculated, isDayRollup, isLookup } from "../shared/index.js";
import { CASELESS_TYPES } from "../shared/fieldChecks.js";
import { OWNER_KEY, ownerFieldOf } from "../shared/tableAccess.js";
import { EVERY_AMOUNT_MAX, EVERY_DAYS_MAX } from "../shared/rhythm.js";
import { isMultiple } from "../shared/multiple.js";
import { applyPlan, exprSql } from "./sqlPlan.js";

// One AnyAPI instance per home on each server (D-35, D-15). Instances are cheap (json-rest-api
// 2.1: shared registry, no start-up checks) and disposable: they are rebuilt from the field
// registry. Table ids are AnyAPI resource names and field ids are AnyAPI field names, so renames
// never touch AnyAPI. Other servers learn about changes through notices: "apps-schema" carries
// AnyAPI's own schema versions, "apps-registry" says the registry changed (rebuild).
// A draft's practice copy (D-71) is another tenant of the same tables, `ws:<home>:p:<copy id>`,
// with an instance of its own: the copy's records live in PostgreSQL like any home's, so every
// server reads and writes the same copy. A copy id is never reused (Reset makes a new one).
export const STORAGE_TYPES = {
  text: "string",
  email: "string",
  phone: "string",
  choice: "string",
  link: "string",
  number: "number",
  money: "number",
  date: "date",
  yesno: "boolean",
  // A member of the home (their user id), a web address and long notes are text; tags a list; a time a timestamp.
  person: "string",
  url: "string",
  longtext: "string",
  tags: "array",
  datetime: "dateTime",
  // A record's file or picture: { path, name, size, type }, its place in the home's Database files.
  file: "object",
  image: "object",
  // A record's number in its table's sequence (D-334), with the field's prefix: text the gate writes as the record is made.
  sequence: "string",
  // A place's address (text, shown as a link to it on a map) and a colour of the palette (its name), D-334.
  address: "string",
  colour: "string",
  // A rating's number of stars, a duration's minutes and a time of day's "HH:MM" (D-334).
  rating: "number",
  duration: "number",
  time: "string"
};

export const OBSOLETE = "obsolete_at";
// The newest records of each table a practice copy starts with (D-71).
export const PRACTICE_RECORDS = 1000;
// The most homes' instances one server keeps: past it, the one used longest ago goes (and stops hearing its notices), built
// again on its next read.
const MAX_INSTANCES = 500;
const quiet = { error: (...args) => console.error(...args), warn() {}, info() {}, debug() {}, trace() {}, log() {} };

const tenantOf = (workspaceId) => `ws:${workspaceId}`;
const PRACTICE_MARK = ":p:";
// The rows one delete of a deleted account's homes' records or links takes (D-314), so it holds no lock for long.
const CLEAR_BATCH = 1000;
const practiceTenantOf = (workspaceId, copyId) => `${tenantOf(workspaceId)}${PRACTICE_MARK}${copyId}`;
// An instance's key: the home's id, or the home's and its practice copy's.
const keyOf = (workspaceId, copyId = null) => (copyId ? `${workspaceId}${PRACTICE_MARK}${copyId}` : String(workspaceId));
// The tables and fields a practice instance declared: one changes, and it is built again (schema follows).
const shapeOf = (tables) => tables.map((table) => `${table.id}:${table.fields.map((field) => field.id).join(",")}`).join(";");

/**
 * A unique field (D-140, amended 2026-12-17) as AnyAPI keeps it, or null: the database refuses a second live record with
 * its value, through the record store's unique keys, which a trigger fills from the row, so a server whose tables don't
 * yet know the field is unique, or a write that never asks the app, can't slip one past. Compared as people expect: text,
 * email and web address without case, a phone, a number and a link (its record's id) as stored; an empty value never
 * counts, nor a put-away record's (`OBSOLETE`), and on a personal table (D-145) each person's values are their own (its
 * owner field, the scope). A removed field is unique no more, and frees its key.
 * @param {{ type: string, options?: object, obsolete?: boolean }} field
 * @param {{ fields: object[] }} table the field's table, with its fields as they are (its owner field)
 */
export function uniqueDeclaration(field, table) {
  if (!field.options?.unique || field.obsolete || isCalculated(field)) return null;
  const owner = ownerFieldOf(table);
  return { scope: owner ? [owner.id] : [], ignoreCase: CASELESS_TYPES.has(field.type), liveWhenNull: OBSOLETE };
}

/**
 * The database's refusal of a value another live record of a unique field holds: json-rest-api's
 * REST_API_UNIQUE_VIOLATION, wrapped or not, as `{ field, value }` (the field's id and the value written, as far as the
 * record store could tell), or `{ field: undefined, value: null }` for a statement of the gate's own that broke a key
 * (a fill's UPDATE); else null.
 * @param {unknown} error
 */
export function uniqueViolationOf(error) {
  for (let current = error, depth = 0; current && typeof current === "object" && depth < 10; current = current.cause, depth += 1) {
    if (current.code === "REST_API_UNIQUE_VIOLATION") return { field: current.details?.field, value: current.details?.value ?? null };
    if (current.code === "23505" && /^any_records_unique_key_\d+$/u.test(String(current.constraint ?? ""))) return { field: undefined, value: null };
  }
  return null;
}

/**
 * A stored field as AnyAPI declares it, whether its table is made or the field added to it (`table`, with its fields, for
 * a unique one's declaration). A link takes one of the indexed slots, so a filter on it (related records, a screen's
 * `contact == params.id`) reads only the rows it finds (D-130). AnyAPI chooses a field's slot when the field is made,
 * and refuses to declare indexed a field stored in a plain slot: the links made before links were indexed were moved
 * into indexed slots by the record store (migration 20270207120000_links_in_indexed_slots.cjs).
 */
export const fieldStorage = (field, table) => {
  const unique = uniqueDeclaration(field, table);
  // A person or link field holding several (D-334) keeps a list of ids, which a filter reads with `in` (sqlPlan's has).
  if (isMultiple(field)) return { type: "array", nullable: true };
  return {
    type: STORAGE_TYPES[field.type],
    nullable: true,
    // A personal table's owner (D-145) is in every read's filter: the one a table is made with, and a person field keyed
    // as one, which a template's update adds before its own step makes it the owner (templates.js, registry.js makeOwner).
    ...(field.type === "link" || field.options?.owner === true || (field.type === "person" && field.key === OWNER_KEY) ? { indexed: true } : {}),
    ...(unique ? { unique } : {})
  };
};

/**
 * A table's column for a field id in AnyAPI's canonical storage (`adapter`, the table's storage adapter): "id" is the
 * record's own id (a where may match it, D-166); a field with no stored column of its own is refused, naming it.
 */
const columnsOf = (adapter, table) => (fieldId) => {
  if (fieldId === "id") return adapter.getIdColumn();
  const column = adapter.translateColumn(fieldId);
  if (!column || column === fieldId) throw new Error(`${table.label} has no stored field "${fieldId}".`);
  return column;
};

/**
 * A roll-up's totals (rollups.js, D-140) when one of its measures adds up a calculated amount, which AnyAPI's aggregate
 * measures only by stored fields: `table`'s live records in `api` (a home's instance or its practice copy's) that `where`
 * keeps, grouped by the field `groupBy` in its order, a page at a time, in one statement in `trx`. Each measure is
 * `{ count: "*" }`, or a sum, smallest or largest of a stored field (its id) or of `{ expr, cents }`: arithmetic over the
 * record's number fields (where.js exprOf, by ids), each record's worked out in the database as the record shows it,
 * an empty field as 0 and money (`cents`) rounded to whole cents as Math.round rounds them (calculated.js). Answers
 * `{ data }` as the aggregate does: a row a group, its key by `groupBy` and its measures by name.
 * @param {object} api
 * @param {{ id: string, label: string }} table
 * @param {{ groupBy: string, measures: Record<string, object>, where: object | null, page: { size: number, number?: number } }} totals
 * @param {import("knex").Knex.Transaction} trx
 */
export async function groupedTotals(api, table, { groupBy, measures, where, page }, trx) {
  const adapter = api.knex.helpers.getStorageAdapter(table.id);
  if (!adapter?.isCanonical()) throw new Error(`${table.label}'s records can't be added up here.`);
  const slot = columnsOf(adapter, table);
  const key = slot(groupBy);
  const query = adapter.buildBaseQuery({ transaction: trx }).select({ [groupBy]: key }).whereNull(slot(OBSOLETE)).groupBy(key);
  if (where) query.where((builder) => applyPlan(builder, where.plan, where, slot, trx));
  for (const [name, measure] of Object.entries(measures)) {
    const [fn, measured] = Object.entries(measure)[0];
    if (fn === "count") {
      query.select(trx.raw("count(*) as ??", [name]));
      continue;
    }
    const amount = typeof measured === "string"
      ? trx.ref(slot(measured))
      : exprSql(measured.expr, slot, trx, { emptyAsZero: true });
    const value = typeof measured !== "string" && measured.cents ? trx.raw("floor(? + 0.5)", [amount]) : amount;
    if (fn === "sum") query.select(trx.raw("sum(?) as ??", [value, name]));
    else if (fn === "min") query.select(trx.raw("min(?) as ??", [value, name]));
    else if (fn === "max") query.select(trx.raw("max(?) as ??", [value, name]));
    else throw new Error(`A total is a count, sum, min or max, not "${fn}".`);
  }
  const size = page.size;
  const rows = await query.orderBy(key).limit(size).offset(((page.number ?? 1) - 1) * size);
  return { data: rows };
}

/**
 * Takes a lock on each of `keys` (texts naming values, such as a table's fields unique together and the values a record
 * gives them, D-334) until `trx` ends, in one statement, in the keys' order so two writes taking several never wait on
 * each other in a ring: a second write of the same values waits here until the first's transaction ends, then reads
 * what it wrote. A key is PostgreSQL's hash of the text, so two texts sharing one only wait on each other.
 * @param {import("knex").Knex.Transaction} trx
 * @param {string[]} keys
 */
export async function lockValues(trx, keys) {
  if (!keys.length) return;
  await trx.raw("select pg_advisory_xact_lock(hashtext(k)) from (select distinct unnest(?::text[]) as k order by k) as keys", [keys]);
}

/**
 * Locks records of `table` in `api` (bound to a transaction, as lockRecord's) until that transaction ends, in one
 * statement, in id order so two writes locking several never wait on each other in a ring. Ids that aren't there lock
 * nothing.
 * @param {object} api
 * @param {{ id: string, label: string }} table
 * @param {string[]} ids
 */
export async function lockRecords(api, table, ids) {
  if (!api.trx) throw new Error("A record is locked only in a transaction.");
  const adapter = api.knex.helpers.getStorageAdapter(table.id);
  if (!adapter?.isCanonical()) throw new Error(`${table.label}'s records can't be locked here.`);
  const column = adapter.getIdColumn();
  const wanted = [...new Set(ids.map(String))];
  const query = adapter.buildBaseQuery({ transaction: api.trx });
  await (wanted.length === 1 ? query.where(column, wanted[0]) : query.whereIn(column, wanted).orderBy(column)).select(column).forUpdate();
}

/** Whether a field has a slot: a calculated field (D-78), a lookup or a day roll-up (D-334) is worked out whenever a record is read. */
const isStored = (field) => !isCalculated(field) && !isLookup(field) && !isDayRollup(field);

function resourceSchema(table) {
  const schema = { [OBSOLETE]: { type: "dateTime", nullable: true } };
  for (const field of table.fields) if (isStored(field)) schema[field.id] = fieldStorage(field, table);
  return schema;
}

/**
 * One AnyAPI instance per home on this server (see above).
 * @param {object} dependencies
 * @param {import("@jskit-ai/database-runtime/server/types").RuntimeKnex} dependencies.knex
 * @param {import("@local/notices/server/types").Notices} dependencies.notices
 * @param {(workspaceId: string) => Promise<object[]>} dependencies.loadTables a home's tables with their fields,
 *   obsolete ones included (tables.js), read in the home's system context
 */
export function createAnyapi({ knex, notices, loadTables }) {
  const registry = new AnyapiRegistry({ knex, cacheSize: 5000 });
  const instances = new Map();
  // This server's own name on a registry notice for a change it already made to its instance (a new table or field):
  // it keeps that instance, which rebuilding would declare every table of the home again; other servers drop theirs.
  const origin = randomUUID();

  /**
   * Page `where` plans arrive in the caller context; the row-policy helper maps fields to slots.
   * `ids` reads the given records (by AnyAPI's string ids) in one query instead of one get() each.
   */
  const rowPolicy = ({ query, context, column }) => {
    if (context?.ids) query.whereIn(column("id"), context.ids);
    if (context?.where) query.where((builder) => applyPlan(builder, context.where.plan, context.where, column, knex));
    if (!context?.includeObsolete) query.whereNull(column(OBSOLETE));
    // A list ordered by a calculated number (D-140), worked out in the database, before AnyAPI's own order; records
    // where it's empty come last either way.
    if (context?.order) {
      const expr = exprSql(context.order.expr, column, knex);
      if (context.order.desc) query.orderByRaw("? desc nulls last", [expr]);
      else query.orderByRaw("? asc nulls last", [expr]);
    }
    return true;
  };

  async function declare(api, table) {
    await api.addResource(table.id, { schema: resourceSchema(table), rowPolicy });
  }

  /**
   * `table` (with its fields as they will be) declared to AnyAPI again, in the transaction of `txOptions`, as the home's
   * instance declares it: a field made unique gets its keys there, every live record's, and while two live records share
   * a value AnyAPI refuses it (RestApiUniqueViolationError, naming the field and the value) and changes nothing, so the
   * transaction goes on to refuse in its own words; a field no longer unique frees its key. On an instance of its own,
   * whose registration (AnyAPI's register, given the transaction) is the change; each server's instance takes the new
   * declaration as the registry's change notice drops it (registry.js changed).
   * @param {string} workspaceId
   * @param {{ id: string, fields: object[] }} table
   * @param {{ trx: any }} txOptions
   */
  async function redeclare(workspaceId, table, txOptions) {
    const inTransaction = new Proxy(registry, {
      get: (target, name) => {
        if (name === "register") return (definition, given = {}) => target.register(definition, { ...given, transaction: txOptions.trx });
        // Its methods on the registry itself (they keep private state); its `knex` as it is.
        return Object.hasOwn(AnyapiRegistry.prototype, name) ? target[name].bind(target) : target[name];
      }
    });
    const api = new JsonRestApi({ name: `apps-${workspaceId}-${table.id}`, logger: quiet });
    await api.use(RestApiPlugin, { format: "plain", returning: "full", queryMaxLimit: PAGE_MAX });
    const tenantId = tenantOf(workspaceId);
    await api.use(RestApiAnyapiKnexPlugin, { knex, tenantId, registry: inTransaction, ensureSchema: false, ownsKnex: false });
    await api.use(RowPolicyPlugin);
    try {
      await declare(api, table);
    } finally {
      registry.invalidateDescriptor(tenantId, table.id);
    }
  }

  /**
   * A home's instance, or (with `copyId`) its practice copy's, declaring `tables` when given (the
   * caller's, which a practice copy follows) or else the home's from the registry.
   */
  async function build(workspaceId, copyId, tables) {
    const key = keyOf(workspaceId, copyId);
    const api = new JsonRestApi({ name: `apps-${key}`, logger: quiet });
    // json-rest-api caps a page at 100 records unless told otherwise; the gate's pages hold PAGE_MAX.
    await api.use(RestApiPlugin, { format: "plain", returning: "full", queryMaxLimit: PAGE_MAX });
    await api.use(RestApiAnyapiKnexPlugin, {
      knex,
      tenantId: copyId ? practiceTenantOf(workspaceId, copyId) : tenantOf(workspaceId),
      registry,
      ensureSchema: false,
      ownsKnex: false,
      schemaCheckInterval: 5000,
      onSchemaChanged: (change) => notices.publish("apps-schema", key, change).catch((error) => console.warn("Publishing a change notice failed; other servers catch up on their next read.", error))
    });
    await api.use(RowPolicyPlugin);
    // Every field ever made is declared, obsolete ones too: AnyAPI keeps their slots.
    for (const table of tables ?? (await loadTables(String(workspaceId)))) await declare(api, table);
    const unsubscribe = [
      notices.subscribe("apps-schema", key, (change) => api.anyapi.handleSchemaChange(change).catch(() => drop(key))),
      notices.subscribe("apps-registry", workspaceId, (change) => !(change?.from === origin && change.inPlace) && drop(key))
    ];
    return { api, unsubscribe };
  }

  /** Drops an instance by its key (a home's id for the home's own). */
  function drop(key) {
    const entry = instances.get(String(key));
    instances.delete(String(key));
    entry?.ready.then((built) => built.unsubscribe.forEach((stop) => stop()), () => {});
  }

  async function instance(workspaceId, copyId = null, tables = null) {
    const key = keyOf(workspaceId, copyId);
    const shape = tables ? shapeOf(tables) : null;
    let entry = instances.get(key);
    if (entry && entry.shape !== shape) {
      drop(key);
      entry = null;
    }
    if (entry) {
      instances.delete(key);
      instances.set(key, entry);
    } else {
      const ready = build(workspaceId, copyId, tables);
      entry = { ready, shape };
      instances.set(key, entry);
      ready.catch(() => instances.get(key) === entry && instances.delete(key));
      if (instances.size > MAX_INSTANCES) drop(instances.keys().next().value);
    }
    return (await entry.ready).api;
  }

  /**
   * A home's own instance: its live records. Given the home's `tables` (the registry's), one that lacks any of them is
   * built again, from the tables committed by then. A table is declared on the instance its making took before its
   * transaction; when that instance was dropped meanwhile (another call's refusal drops it) and a read built the next
   * one before the table was committed, the next one never had it, and every call on the table found no resource.
   * @param {string} workspaceId
   * @param {ReadonlyArray<{ id: string }> | null} [tables]
   */
  async function instanceFor(workspaceId, tables = null) {
    const api = await instance(workspaceId);
    if (!tables || tables.every((table) => api.resources[table.id])) return api;
    // Only the instance found lacking goes: another caller may have built the next one already, while this one waited.
    const key = keyOf(workspaceId);
    const current = instances.get(key);
    if (current && (await current.ready.catch(() => null))?.api === api && instances.get(key) === current) drop(key);
    return instance(workspaceId);
  }

  /**
   * A draft's practice copy's instance (D-71), declaring the home's `tables` (all of them, obsolete
   * ones too, as the registry gives them); when they change, it is built again with them.
   */
  const practiceFor = (workspaceId, copyId, tables) => instance(workspaceId, copyId, tables);

  /**
   * A table's newest PRACTICE_RECORDS records, obsolete ones too, oldest first, as a practice copy takes them (D-71):
   * by AnyAPI's row id, which grows as records are made, each with its own id, so links between copied records still
   * hold. Read from the home's live records outside any transaction: practice.js reads them before it takes the copy's
   * row lock, as the one holding it must need no other connection.
   */
  async function newestRecords(workspaceId, table) {
    const live = await instanceFor(workspaceId);
    const newest = await knex("any_records")
      .where({ tenant_id: tenantOf(workspaceId), resource: table.id })
      .orderBy("id", "desc")
      .limit(PRACTICE_RECORDS)
      .pluck("logical_id");
    const ids = newest.reverse();
    const stored = table.fields.filter(isStored);
    const records = [];
    for (let start = 0; start < ids.length; start += PAGE_MAX) {
      const batch = ids.slice(start, start + PAGE_MAX);
      const { data } = await live.resources[table.id].query(
        { queryParams: { page: { size: batch.length } } },
        { ids: batch, includeObsolete: true }
      );
      const byId = new Map(data.map((row) => [String(row.id), row]));
      for (const id of batch.filter((each) => byId.has(each))) {
        const row = byId.get(id);
        const values = stored.map((field) => [field.id, row[field.id] ?? null]);
        records.push(Object.fromEntries([["id", id], [OBSOLETE, row[OBSOLETE] ?? null], ...values]));
      }
    }
    return records;
  }

  /**
   * Writes a table's `records` (newestRecords') into its practice copy, in the caller's transaction (`txOptions.trx`)
   * and on its connection only. The copy's instance is the one practiceFor already built for these `tables`.
   */
  async function copyTable(workspaceId, copyId, tables, table, records, txOptions) {
    const practice = await practiceFor(workspaceId, copyId, tables);
    for (let start = 0; start < records.length; start += PAGE_MAX) {
      const data = records.slice(start, start + PAGE_MAX);
      await practice.resources[table.id].postMany({ data, returning: "minimal", transaction: txOptions.trx }, { includeObsolete: true });
    }
  }

  /**
   * Empties a practice copy's records, in the caller's transaction (`txOptions.trx`): a saved test's copy (D-175),
   * emptied between its tests. With `drop`, the copy goes whole: its AnyAPI slots too and this server's instance of it
   * (others drop theirs as they leave their caches: the id is never used again), as a draft's copy goes (practice.js) and
   * a test's once its tests are done. A test run inside a transaction (a template's update runs its tests in its own)
   * writes the copy there, and so clears it there.
   */
  async function clearPractice(workspaceId, copyId, txOptions, { drop: dropping = false } = {}) {
    const tenant = practiceTenantOf(workspaceId, copyId);
    await txOptions.trx("any_links").where({ tenant_id: tenant }).del();
    await txOptions.trx("any_records").where({ tenant_id: tenant }).del();
    if (dropping) {
      // Its unique keys go with it, and its field and relationship slots (ON DELETE CASCADE).
      await txOptions.trx("any_unique_keys").where({ tenant_id: tenant }).del();
      await txOptions.trx("any_resource_configs").where({ tenant_id: tenant }).del();
      drop(keyOf(workspaceId, copyId));
    }
  }

  /** Every practice copy AnyAPI holds slots for, as { workspaceId, copyId }: for the sweep's leftovers. */
  async function practiceCopies() {
    const tenants = await knex("any_resource_configs").distinct("tenant_id").whereLike("tenant_id", `ws:%${PRACTICE_MARK}%`).pluck("tenant_id");
    return tenants.map((tenant) => {
      const [home, copyId] = tenant.slice("ws:".length).split(PRACTICE_MARK);
      return { workspaceId: home, copyId };
    });
  }

  /**
   * The tenants of the homes `homeIds` (D-314): each home's own, and every practice copy of theirs AnyAPI holds slots
   * for, in one read however many homes, of their slots alone: one `like` a home, each a range of the tenant's index
   * (`like any` of a list reads every home's slots).
   * @param {string[]} homeIds
   */
  async function tenantsOf(homeIds) {
    if (!homeIds.length) return [];
    const copies = await knex("any_resource_configs").distinct("tenant_id")
      .where((query) => {
        for (const homeId of homeIds) query.orWhereLike("tenant_id", `${tenantOf(homeId)}${PRACTICE_MARK}%`);
      })
      .pluck("tenant_id");
    return [...homeIds.map((homeId) => tenantOf(homeId)), ...copies.sort()];
  }

  /**
   * Deletes up to CLEAR_BATCH of `tenant`'s rows in `table` (any_records or any_links), in one statement: whether it
   * took a full batch, so more may be left (D-314).
   * @param {string} tenant
   * @param {"any_records" | "any_links"} table
   */
  async function clearSome(tenant, table) {
    const batch = knex(table).select("id").where({ tenant_id: tenant }).limit(CLEAR_BATCH);
    return (await knex(table).whereIn("id", batch).del()) === CLEAR_BATCH;
  }

  /**
   * `tenant`'s unique keys and slots (its field and relationship slots go with them, ON DELETE CASCADE), once clearSome
   * has emptied its records and links (D-314); this server's instance of it goes too.
   * @param {string} tenant
   */
  async function dropTenant(tenant) {
    await knex("any_unique_keys").where({ tenant_id: tenant }).del();
    await knex("any_resource_configs").where({ tenant_id: tenant }).del();
    drop(tenant.slice(tenantOf("").length));
  }

  /**
   * How often something runs out (D-164, shared/rhythm.js says what each figure is), for each group of `groupBy` (a
   * field id) over `table`'s records in `api` (a home's instance or its practice copy's, whose tenant and table its
   * storage scopes every read to), in one statement however many groups and records: their days, amounts and each
   * group's last day (a window), each group's count, first and last day, its amounts and the last day's, then the
   * figures. Obsolete records, those without a date and those `where` (a compiled plan, the gate's, with a person's or
   * visitor's reach already in it) leaves out aren't counted. The soonest due first, then by key, at most `max`:
   * `capped` says there were more. In the run's transaction when `api` is bound to one (its `trx`, the gate's apiFor).
   * @param {object} api
   * @param {{ id: string, label: string }} table
   * @param {object | null} where
   * @param {{ groupBy: string, date: string, amount?: string | null, max: number }} every field ids
   */
  async function everyGroups(api, table, where, { groupBy, date, amount = null, max }) {
    const adapter = api.knex.helpers.getStorageAdapter(table.id);
    if (!adapter?.isCanonical()) throw new Error(`${table.label}'s records can't be read here.`);
    const slot = columnsOf(adapter, table);
    const day = slot(date);
    // A date field is kept as its YYYY-MM-DD text.
    const dayOf = knex.raw("substr(??, 1, 10)::date", [day]);
    const rows = adapter.buildBaseQuery({})
      .select({ key: slot(groupBy) })
      .select(knex.raw("? as day", [dayOf]))
      // An amount that isn't a number counts as one, as an empty one does, and at most EVERY_AMOUNT_MAX either way.
      .select(amount
        ? knex.raw(
          "case when ?? is null or ??::float8 in ('NaN', 'Infinity', '-Infinity') then 1::float8 else least(greatest(??::float8, ?), ?) end as amount",
          [slot(amount), slot(amount), slot(amount), -EVERY_AMOUNT_MAX, EVERY_AMOUNT_MAX]
        )
        : knex.raw("1::float8 as amount"))
      .select(knex.raw("max(?) over (partition by ??) as last_day", [dayOf, slot(groupBy)]))
      .whereNull(slot(OBSOLETE))
      .whereNotNull(day);
    if (where) rows.where((builder) => applyPlan(builder, where.plan, where, slot, knex));
    const totals = knex.from(rows.as("r")).select("key").groupBy("key")
      .select(knex.raw("count(*)::int as count, min(day) as first_day, max(day) as last_day, sum(amount) as total"))
      .select(knex.raw("sum(amount) filter (where day = last_day) as last_amount"));
    // Units used a day: the amounts before the last day, over the days from the first to the last.
    const perDay = knex.from(totals.as("s")).select("key", "count", "last_day", "last_amount").select(knex.raw(
      "case when last_day > first_day and total - last_amount > 0 then (total - last_amount) / (last_day - first_day) end as per_day"
    ));
    // The days one unit and the last day's amount last, from none to EVERY_DAYS_MAX, never divided out past it (rhythm.js
    // rhythmFigures), so a tiny rate or a huge amount can't overflow the division or the due date.
    const lasts = knex.from(perDay.as("f")).select("key", "count", "per_day", "last_day")
      .select(knex.raw(
        "case when per_day is null then null when 1 >= ? * per_day then ?::float8 else 1 / per_day end as usual_days",
        [EVERY_DAYS_MAX, EVERY_DAYS_MAX]
      ))
      .select(knex.raw(
        "case when per_day is null then null when last_amount <= 0 then 0::float8 when last_amount >= ? * per_day then ?::float8 else last_amount / per_day end as lasts_days",
        [EVERY_DAYS_MAX, EVERY_DAYS_MAX]
      ));
    const found = await (api.trx ?? knex).from(lasts.as("l"))
      .select("key", "count", "per_day", "usual_days", "lasts_days")
      .select(knex.raw("to_char(last_day, 'YYYY-MM-DD') as last"))
      .select(knex.raw("to_char(last_day + floor(lasts_days + 0.5)::int, 'YYYY-MM-DD') as due_on"))
      .orderByRaw('due_on asc nulls last, "key" asc nulls last')
      .limit(max + 1);
    const figure = (value) => (value === null || value === undefined ? null : Number(value));
    return {
      capped: found.length > max,
      groups: found.slice(0, max).map((row) => ({
        key: row.key instanceof Date ? row.key.toISOString().slice(0, 10) : (row.key ?? null),
        count: Number(row.count),
        last: row.last,
        perDay: figure(row.per_day),
        usualDays: figure(row.usual_days),
        lastsDays: figure(row.lasts_days),
        dueOn: row.due_on ?? null
      }))
    };
  }

  /**
   * The day roll-ups' runs (D-334, dayRollups.js) of the records `ids` of the table `link` points to: for each that a
   * live record of `table` in `api` links to on a day of its date field `date` up to `today` (none after it), the latest
   * such day (`last`, YYYY-MM-DD) and how many days in a row end on it (`streak`). One statement however many records and
   * days: the days each record has, in the database, numbered from the latest back, a day plus its number the same along
   * a run. Only the records `where` keeps (a roll-up's filter, the reader's reach) count. A Map of linked id → its run.
   * @param {object} api
   * @param {{ id: string, label: string }} table
   * @param {object | null} where
   * @param {{ link: string, date: string, ids: string[], today: string }} runs
   */
  async function dayRuns(api, table, where, { link, date, ids, today }) {
    const adapter = api.knex.helpers.getStorageAdapter(table.id);
    if (!adapter?.isCanonical()) throw new Error(`${table.label}'s records can't be read here.`);
    const slot = columnsOf(adapter, table);
    // A date field is kept as its YYYY-MM-DD text.
    const dayOf = knex.raw("substr(??, 1, 10)::date", [slot(date)]);
    const days = adapter.buildBaseQuery({})
      .select({ key: slot(link) })
      .select(knex.raw("? as day", [dayOf]))
      .whereNull(slot(OBSOLETE))
      .whereIn(slot(link), ids)
      .whereNotNull(slot(date))
      .whereRaw("? <= ?::date", [dayOf, today])
      .groupByRaw("1, 2");
    if (where) days.where((builder) => applyPlan(builder, where.plan, where, slot, knex));
    const numbered = knex.from(days.as("d")).select("key", "day")
      .select(knex.raw("day + (row_number() over (partition by key order by day desc))::int as run"))
      .select(knex.raw("max(day) over (partition by key) + 1 as top"));
    const found = await (api.trx ?? knex).from(numbered.as("n")).select("key")
      .select(knex.raw("to_char(max(day), 'YYYY-MM-DD') as last, count(*)::int as streak"))
      .whereRaw("run = top")
      .groupBy("key");
    return new Map(found.map((row) => [String(row.key), { last: row.last, streak: Number(row.streak) }]));
  }

  /**
   * How many live records of `table` in `api` (a home's instance or its practice copy's) hold each tag of the tags field
   * `groupBy` (a field id), for a records piece's chips (library.js, D-334): one group a tag, never one a list of tags,
   * in one statement however many records, each record's list taken apart in the database. Obsolete records and those
   * `where` (the gate's compiled plan, with a person's or visitor's reach in it) leaves out aren't counted, nor a record
   * with no tags. The most held first, then by tag, at most `max`: `capped` says there were more. In the run's
   * transaction when `api` is bound to one.
   * @param {object} api
   * @param {{ id: string, label: string }} table
   * @param {object | null} where
   * @param {{ groupBy: string, max: number }} tags
   */
  async function tagGroups(api, table, where, { groupBy, max }) {
    const adapter = api.knex.helpers.getStorageAdapter(table.id);
    if (!adapter?.isCanonical()) throw new Error(`${table.label}'s records can't be read here.`);
    const slot = columnsOf(adapter, table);
    const held = slot(groupBy);
    const rows = adapter.buildBaseQuery({})
      .select(knex.raw("jsonb_array_elements_text(??::jsonb) as key", [held]))
      .whereNull(slot(OBSOLETE))
      .whereRaw("jsonb_typeof(??::jsonb) = 'array'", [held]);
    if (where) rows.where((builder) => applyPlan(builder, where.plan, where, slot, knex));
    const found = await (api.trx ?? knex).from(rows.as("t")).select("key").select(knex.raw("count(*)::int as count"))
      .groupBy("key").orderBy([{ column: "count", order: "desc" }, { column: "key", order: "asc" }]).limit(max + 1);
    return { capped: found.length > max, totals: found.slice(0, max).map((row) => ({ key: row.key, count: Number(row.count) })) };
  }

  /**
   * How many live records each of `tables` holds in `api` (a home's instance), each within its own `where` from `wheres`
   * (by table id: a personal table's, the acting person's), in one statement however many tables: each table's count
   * reads its own index range (its home and table). A Map of table id → count.
   * @param {object} api
   * @param {{ id: string, label: string }[]} tables
   * @param {Map<string, object | null>} [wheres]
   */
  async function liveCounts(api, tables, wheres = new Map()) {
    if (!tables.length) return new Map();
    const counts = tables.map((table) => {
      const adapter = api.knex.helpers.getStorageAdapter(table.id);
      if (!adapter?.isCanonical()) throw new Error(`${table.label}'s records can't be read here.`);
      const slot = columnsOf(adapter, table);
      const count = adapter.buildBaseQuery({}).select(knex.raw("?::text as table_id, count(*)::int as count", [table.id])).whereNull(slot(OBSOLETE));
      const where = wheres.get(table.id);
      if (where) count.where((builder) => applyPlan(builder, where.plan, where, slot, knex));
      return count;
    });
    const [first, ...rest] = counts;
    const rows = await (api.trx ?? knex).from((rest.length ? first.unionAll(rest, true) : first).as("c")).select("table_id", "count");
    return new Map(rows.map((row) => [row.table_id, Number(row.count)]));
  }

  /**
   * The value of field `fieldId` most live records of `table` in `api` share, as `{ value, count }`, or null when no two
   * do: whether the field can be made unique (registry.js changeChecks). Compared as a unique value is checked
   * (recordChecks.js): without case when `lower` (text, email, web address), an empty value never, and each person's own
   * on a personal table (`owner`, its owner field's id). One statement, in the transaction of `txOptions` when given (the
   * registry's that changes the field), on its connection.
   * @param {object} api
   * @param {{ id: string, label: string }} table
   * @param {string} fieldId
   * @param {{ lower?: boolean, owner?: string | null, txOptions?: { trx: any } | null }} [how]
   */
  async function sharedValue(api, table, fieldId, { lower = false, owner = null, txOptions = null } = {}) {
    const adapter = api.knex.helpers.getStorageAdapter(table.id);
    if (!adapter?.isCanonical()) throw new Error(`${table.label}'s records can't be read here.`);
    const slot = columnsOf(adapter, table);
    const held = slot(fieldId);
    const compared = lower ? knex.raw("lower(??)", [held]) : knex.ref(held);
    const groups = adapter.buildBaseQuery({})
      .select(knex.raw("min(??) as value, count(*)::int as count", [held]))
      .whereNull(slot(OBSOLETE))
      .whereNotNull(held)
      .whereRaw("??::text <> ''", [held])
      .groupBy(compared);
    if (owner) groups.groupBy(slot(owner));
    const [top] = await (txOptions?.trx ?? api.trx ?? knex).from(groups.as("g")).select("value", "count").where("count", ">", 1).orderBy("count", "desc").limit(1);
    return top ? { value: top.value, count: Number(top.count) } : null;
  }

  /**
   * The most live records of `table` in `api` holding the same values in each of the fields `fieldIds` at once, when two
   * or more do, else 0: whether the fields can be made unique together (registry.js changeUniqueTogether, D-334).
   * Compared as the data gate compares them (uniqueTogether.js): the fields in `lower` without case, a record with any of
   * them empty never, and each person's own on a personal table (`owner`, its owner field's id). One statement, in the
   * transaction of `txOptions` (the registry's that changes the table).
   * @param {object} api
   * @param {{ id: string, label: string }} table
   * @param {string[]} fieldIds
   * @param {{ lower?: string[], owner?: string | null, txOptions: { trx: any } }} how
   */
  async function sharedTogether(api, table, fieldIds, { lower = [], owner = null, txOptions }) {
    const adapter = api.knex.helpers.getStorageAdapter(table.id);
    if (!adapter?.isCanonical()) throw new Error(`${table.label}'s records can't be read here.`);
    const slot = columnsOf(adapter, table);
    const groups = adapter.buildBaseQuery({}).select(knex.raw("count(*)::int as count")).whereNull(slot(OBSOLETE));
    for (const fieldId of fieldIds) {
      const held = slot(fieldId);
      groups.whereNotNull(held).whereRaw("??::text <> ''", [held]).groupBy(lower.includes(fieldId) ? knex.raw("lower(??)", [held]) : knex.ref(held));
    }
    if (owner) groups.groupBy(slot(owner));
    const [top] = await txOptions.trx.from(groups.as("g")).select("count").where("count", ">", 1).orderBy("count", "desc").limit(1);
    return top ? Number(top.count) : 0;
  }

  /**
   * Locks one record of `table` in `api` (a home's instance or its practice copy's, bound to a transaction: the gate's
   * apiFor with the ctx's `txOptions`) until that transaction ends: a read-then-write such as a button's
   * `=row.quantity - 1` reads the record after it, so two presses at once each count. A record that isn't there locks
   * nothing (the read that follows answers it missing).
   * @param {object} api
   * @param {{ id: string, label: string }} table
   * @param {string} id
   */
  const lockRecord = (api, table, id) => lockRecords(api, table, [id]);

  /**
   * How many live records of `table` in `api` have a range overlapping another's in their group, as the data gate's
   * no-overlap compares them (noOverlap.js): `setting` its start, end and within fields (shared/noOverlap.js noOverlapOf),
   * a record without a start, an end or a group in no range, and each person's own on a personal table (`owner`, its
   * owner field's id). Whether a table's records already keep a no-overlap given it (templateRules.js). One statement:
   * each record, by start within its group, against the latest end before it and the earliest start after it.
   * @param {object} api
   * @param {{ id: string, label: string }} table
   * @param {{ start: { id: string }, end: { id: string }, within?: { id: string } | null }} setting
   * @param {{ owner?: string | null }} [how]
   */
  async function overlapping(api, table, setting, { owner = null } = {}) {
    const adapter = api.knex.helpers.getStorageAdapter(table.id);
    if (!adapter?.isCanonical()) throw new Error(`${table.label}'s records can't be read here.`);
    const slot = columnsOf(adapter, table);
    const [start, end] = [slot(setting.start.id), slot(setting.end.id)];
    const groups = [...(setting.within ? [slot(setting.within.id)] : []), ...(owner ? [slot(owner)] : [])];
    // The group's two parts, each a column or, without it, one value for every record.
    const parts = [0, 1].map((index) => (groups[index] ? knex.ref(groups[index]) : knex.raw("null::int")));
    const id = adapter.getIdColumn();
    const ranges = adapter.buildBaseQuery({})
      .select(knex.raw(
        "?? as s, ?? as e, max(??) over (partition by ?, ? order by ??, ?? rows between unbounded preceding and 1 preceding) as before_end, min(??) over (partition by ?, ? order by ??, ?? rows between 1 following and unbounded following) as after_start",
        [start, end, end, ...parts, start, id, start, ...parts, start, id]
      ))
      .whereNull(slot(OBSOLETE))
      .whereNotNull(start)
      .whereNotNull(end);
    for (const group of groups) ranges.whereNotNull(group).whereRaw("??::text <> ''", [group]);
    const [row] = await (api.trx ?? knex).from(ranges.as("r")).count({ count: "*" }).whereRaw("r.before_end > r.s or r.after_start < r.e");
    return Number(row?.count ?? 0);
  }

  return Object.freeze({
    overlapping,
    origin,
    everyGroups,
    tagGroups,
    dayRuns,
    lockRecord,
    liveCounts,
    sharedValue,
    sharedTogether,
    instanceFor,
    practiceFor,
    newestRecords,
    copyTable,
    practiceCopies,
    clearPractice,
    tenantsOf,
    clearSome,
    dropTenant,
    declare,
    redeclare,
    drop,
    registry
  });
}

/** Pure helpers and data the tests reach directly (rule 64). */
export const __testables = Object.freeze({ tenantOf, practiceTenantOf });
