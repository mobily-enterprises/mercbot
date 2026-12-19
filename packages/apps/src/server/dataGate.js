// readable-check: allow no-transaction-reader - infrastructure: AnyAPI writes a home's runtime tables (no table resource describes them) in the transaction the audit_events handle opened, which it takes as its own Knex transaction
import { publishIn } from "@local/notices/server/publishIn";
import { IMPORT_LIMITS, PAGE_MAX, isCalculated, isFileField, withCalculated } from "../shared/index.js";
import { OBSOLETE } from "./anyapi.js";
import { homeIdOf } from "./callOptions.js";
import { createCalculatedMeasure } from "./calculatedTotals.js";
import { createEveryRead } from "./everyRead.js";
import { createTotalsRead, measuresOf } from "./totalsRead.js";
import { createChangeRecords, same } from "./changeRecords.js";
import { createManyRecords } from "./manyRecords.js";
import { followRollups, rollupStarts, rollupTables } from "./rollups.js";
import { exprFields } from "../shared/where.js";
import { bothWhere } from "./sqlPlan.js";
import { GateError, cleanRecord, pageBefore } from "./validate.js";
import { fromSheet } from "./sheetInput.js";
import { createRecordChecks } from "./recordChecks.js";
import { createLayerLocks } from "./layerLocks.js";
import { createAuditReads } from "./auditReads.js";
import { createRecordFiles } from "./recordFiles.js";
import { createFileEndings } from "./fileEndings.js";
import { createRelatedRecords } from "./relatedRecords.js";
import { actingPerson, createTableGuard } from "./tableGuard.js";
import { gateUpgrades } from "./dataUpgrades.js";
import { isPersonal } from "../shared/tableAccess.js";
import {
  checkFields,
  fence,
  isFenced,
  labelled,
  ownsRecord,
  planFields,
  project,
  refuse,
  rowsWhere,
  visitorInput
} from "./visitorAccess.js";

// A file goes in whole, in one call and one transaction (decision of 2026-12-12): a row refused anywhere leaves nothing.
const IMPORT_MAX = IMPORT_LIMITS.rows;
// A record's history comes this many changes at a time, newest first (history).
const HISTORY_PAGE = 50;
// The record store's calls that read or write rows, which a run's transaction joins (boundTo).
const ROW_CALLS = new Set(["query", "queryAll", "get", "aggregate", "post", "postMany", "patch", "patchMany", "patchWhere"]);

/**
 * A home's record store with every row call joined to `trx` (unless the call names its own): a script's run in one
 * transaction (ctx.txOptions, D-140) reads what it wrote and writes all or nothing.
 */
function boundTo(api, trx) {
  const bind = (resource) => new Proxy(resource, {
    get(target, name) {
      const value = target[name];
      if (!ROW_CALLS.has(name) || typeof value !== "function") return value;
      return (params = {}, ...rest) => value.call(target, { transaction: trx, ...params }, ...rest);
    }
  });
  // `trx` too, for a statement the record store's calls don't make (anyapi.js everyGroups, D-164).
  return { ...api, trx, resources: new Proxy(api.resources, { get: (target, key) => (target[key] ? bind(target[key]) : target[key]) }) };
}
// A calculated field's sum or average is worked out from the records themselves (D-78), read a page
// at a time: past this many, the total is refused rather than slow every view that shows it.
const CALCULATED_TOTALS_MAX = 5000;

/** Where a change came from (ctx.via), with the person a bot or script acted for when there is one (auditRow). */
function viaOf(ctx) {
  const via = ctx.via || {};
  const person = ctx.actor?.type === "person" ? null : actingPerson(ctx);
  return person ? { ...via, person } : via;
}

/**
 * The data gate's writes the database may refuse for a unique value (D-140, amended 2026-12-17), from its record checks
 * (recordChecks.js).
 * @param {object} checks
 * @param {(table: object, data: object[]) => object[]} checks.uniqueCleared
 * @param {(table: object, error: unknown) => Error | null} checks.uniqueRefusal
 * @param {(api: object, table: object, rows: object[], txOptions?: object | null, more?: { before?: object[] }) =>
 *   Promise<Array<{ index: number, error: Error }>>} checks.uniqueTakenIn
 */
function createUniqueWrites({ uniqueCleared, uniqueRefusal, uniqueTakenIn }) {
  /**
   * A write of `table`'s records, `write(trx)`, in `txOptions`' transaction: one that gives a unique field a value another
   * live record holds is refused by the database (D-140, amended 2026-12-17), answered in the field's own words
   * (uniqueRefusal), never retried. In the transaction of the ctx's caller (a button's or script's run), the `checked`
   * rows (`{ api, rows, before }`, as uniqueTakenIn takes them) are first looked for among the live records, without a
   * lock: the record store can't take a refused write back on its own (it allows no savepoint), so the run's transaction
   * would fail whole, where a run that catches the refusal (Invoices' "make the invoice") goes on. A record that gets in
   * first meanwhile is still the database's to refuse, failing the run.
   */
  async function written(ctx, table, txOptions, write, checked = null) {
    if (checked && ctx.txOptions === txOptions) {
      const [taken] = await uniqueTakenIn(checked.api, table, checked.rows, txOptions, { before: checked.before });
      if (taken) throw taken.error;
    }
    try {
      return await write(txOptions.trx);
    } catch (error) {
      throw uniqueRefusal(table, error) ?? error;
    }
  }
  /**
   * Changes to many of `table`'s records (`data`, each `{ id, ...values }`) in `api`, written as `written` writes: the
   * unique values they give emptied first (uniqueCleared), so two records may swap theirs in one call.
   */
  const patchedMany = (ctx, api, table, txOptions, data, checked = null) => written(ctx, table, txOptions, async (trx) => {
    const cleared = uniqueCleared(table, data);
    if (cleared.length) await api.resources[table.id].patchMany({ data: cleared, transaction: trx }, { includeObsolete: true });
    return api.resources[table.id].patchMany({ data, transaction: trx }, { includeObsolete: true });
  }, checked);

  return Object.freeze({
    written,
    patchedMany
  });
}

/** The home a ctx acts in: its call options'. */
const homeOf = (ctx) => homeIdOf(ctx.options);

/** A new record's audit changes: each value given, from nothing. */
const createdChanges = (values) =>
  Object.fromEntries(
    Object.entries(values)
      .filter(([, value]) => value !== null)
      .map(([fieldId, value]) => [fieldId, [null, value]])
  );

/**
 * A save given its transaction (a button's grouped steps, an import's changes) reads, checks and runs its rules in it
 * too, as a script run's does (D-200): its ctx carries it, so links and rules see what earlier steps wrote.
 */
const joined = (ctx, given) => (given && !ctx.txOptions ? { ...ctx, txOptions: given } : ctx);

/**
 * A read's sort and page as AnyAPI takes them. `page.after` (a record id, or "" or "0" for the first page) asks for the
 * records after it in id order, a page without a count, whose cost is its own rows however far into the table it is
 * (an export's pages; the read's `next` names the last when more follow); otherwise a numbered page in `sorted` order.
 */
function pageOf(page, size, number, sorted) {
  const keyset = page.after !== undefined && page.after !== null;
  const after = keyset && !["", "0"].includes(String(page.after)) ? String(page.after) : null;
  if (after && !/^[1-9]\d{0,17}$/u.test(after)) throw new GateError(400, "That isn't a record to read after.", { code: "apps_page_after_invalid" });
  return {
    keyset,
    sortParams: keyset ? ["id"] : sorted.map((entry) => `${entry.desc ? "-" : ""}${entry.field}`),
    pageParams: keyset ? { size, ...(after ? { after: `id:${after}` } : {}) } : { size, number }
  };
}

/** A stored row as a record: its id, whether it's put away, each field's value, its calculated fields worked out. */
function toRecord(table, row) {
  if (!row) return null;
  const record = { id: String(row.id), obsolete: Boolean(row[OBSOLETE]) };
  for (const field of table.fields) record[field.id] = row[field.id] ?? null;
  return withCalculated(table, record);
}

/**
 * A put-away record brought back is checked as one made now is: its table's rules on creating, with nothing before it,
 * see it whole, so it comes back only where it could be made today (not into a claim approved since, not over a room
 * booked since); what they set is checked as a change's is. Answers the restore's values. `parts` are the gate's own.
 */
async function broughtBack({ beforeSave, checkLinks, checkPeople, guard }, ctx, { api, tables, table }, values, before) {
  const stored = table.fields.filter((field) => !field.obsolete && !isCalculated(field));
  const whole = Object.fromEntries(stored.map((field) => [field.id, before[field.id] ?? null]));
  const ruled = await beforeSave(ctx, table, "create", whole, null, cleanRecord);
  const set = Object.fromEntries(Object.entries(ruled).filter(([fieldId, value]) => !same(whole[fieldId], value)));
  if (!Object.keys(set).length) return values;
  await checkLinks(api, tables, table, set, new Map(), ctx);
  await checkPeople(ctx, table, set, before);
  return guard.keepOwner(table, { ...values, ...set }, before);
}

/**
 * Every read and write of a home's records.
 *
 * The only door to a home's records (D-35): screens, the Data tab, bots and imports all come
 * through here. It validates by field type, never deletes, and writes the audit entry in the same
 * transaction as the change. ctx = { options, actor: { type, id, name }, via: { kind, … } }, where
 * `options` are the call options of whoever acts (a member's request, a visitor's or a job's home):
 * the home is theirs, and the audit_events handle writes under them.
 * A visitor's ctx also carries `visitor` and `access`, and every call is held to that access, the
 * one fence around a home's records (D-66, visitorAccess.js).
 * A draft preview's ctx carries `practice` (practice.js): its reads and writes go to the draft's
 * practice copy instead of the home's records, and leave no audit entry and no notice (D-71); what
 * it changed is added to `practice.changes` for the call to report.
 * @param {object} dependencies
 * @param {{ auditEvents: import("@jskit-ai/resource-runtime/server/types").ResourceHandle }} dependencies.resources
 * @param {{ latestActors: (actorIds: string[], options: object) => Promise<object[]>,
 *   recordMaker: (tableId: string, id: string, options: object) => Promise<{ query: object }>,
 *   recordMakers: (tableId: string, ids: string[], options: object) => Promise<Map<string, string>> }} dependencies.repository
 * @param {import("./types.js").Anyapi} dependencies.anyapi
 * @param {import("./types.js").Registry} dependencies.registry
 * @param {import("./types.js").Practices} dependencies.practices
 * @param {(ctx: object, table: object, action: string, values: object, previous: object | null,
 *   clean: Function) => Promise<object>} dependencies.beforeSave Scripts' rules on saving: returns the
 *   values to write, maybe filled in, or throws a GateError to refuse.
 * @param {(ctx: object, table: object, action: string, clean: Function) => Promise<{
 *   apply: (values: object, previous: object | null) => Promise<object>, flush: () => Promise<void> }>} [dependencies.beforeSaveEach]
 *   The same rules read once for many saves (an import): apply runs them for one save, and flush
 *   records the runs made so far together; by default, beforeSave for each and nothing to flush.
 * @param {{ activeIds: (options: object) => Promise<Array<string | number>>, names: (ids: string[], options: object) =>
 *   Promise<Map<string, string>>, roleOf: (userId: string, options: object) => Promise<string | null> }} dependencies.people
 *   the home's members, for person fields: who is in the home now (a person field holds only them) and their names (as a
 *   person field reads back); and someone's role, for private tables (D-138)
 * @param {() => { write: Function, remove: Function, real: Function } | null} dependencies.recordFiles Database files'
 *   writer and reader, which the files feature plugs in at start (null until then: files can't be added)
 */
export function createDataGate({
  resources,
  repository,
  anyapi,
  registry,
  practices,
  beforeSave,
  beforeSaveEach = async (ctx, table, action, clean) => ({
    apply: (values, previous) => beforeSave(ctx, table, action, values, previous, clean),
    flush: async () => {}
  }),
  people,
  recordFiles
}) {
  const { auditEvents } = resources;
  const { membersByName, checkPeople, uniqueCleared, uniqueRefusal, uniqueTakenIn, labelPeople } = createRecordChecks({ people });
  const { written, patchedMany } = createUniqueWrites({ uniqueCleared, uniqueRefusal, uniqueTakenIn });
  const guard = createTableGuard({ tableFor, roleOf: people.roleOf, loadTables: (options) => registry.loadTables(options) });
  const audits = createAuditReads({ auditEvents, apps: resources.apps, repository, masked: guard.maskActivity, people, registry });
  const { newestAudits, nameHistory, activity, actors, actorsListed } = audits;
  const ending = (ctx) => filesEnding(ctx, ctx.txOptions); // what a ctx's transaction removes if it's undone
  const files = createRecordFiles({ impl: recordFiles, homeOf, tableFor, tableAs: guard.tableAs, get, update, ending });
  const relatedRecords = createRelatedRecords({ tableAs: guard.tableAs, canRead: guard.canRead, read });

  /** A table of the call's home by id, or by its live key. */
  async function tableFor(tableIdOrKey, options, { forWrite = false } = {}) {
    const tables = await registry.loadTables(options);
    const table =
      tables.find((entry) => entry.id === tableIdOrKey) || tables.find((entry) => !entry.obsolete && entry.key === tableIdOrKey);
    if (!table) throw new GateError(404, `No table "${tableIdOrKey}".`, { code: "apps_table_not_found", params: { table: tableIdOrKey } });
    if (forWrite && table.obsolete) {
      throw new GateError(409, `${table.label} has been removed and can't be changed.`, {
        code: "apps_table_removed", params: { table: table.label }
      });
    }
    return { table, tables };
  }

  /**
   * The AnyAPI instance a ctx reads and writes `table` in (in a script run's transaction, ctx.txOptions, D-140): the home's,
   * or its practice copy's, which first gets the table, those its links point to and those whose roll-ups it changes.
   */
  async function apiFor(ctx, tables, table) {
    const linked = table.fields.filter((field) => field.type === "link").map((field) => tables.find((entry) => entry.id === field.options?.target));
    const readied = ctx.practice ? new Set([table, ...linked.filter(Boolean), ...rollupTables(tables, table)]) : [];
    for (const each of readied) await practices.ensure(ctx.practice, tables, each, ctx.options);
    const api = await (ctx.practice ? anyapi.practiceFor(homeOf(ctx), ctx.practice.id, tables) : anyapi.instanceFor(homeOf(ctx), tables));
    return ctx.txOptions ? boundTo(api, ctx.txOptions.trx) : api;
  }

  const calculatedMeasure = createCalculatedMeasure({ toRecord, max: CALCULATED_TOTALS_MAX });
  const restoring = { beforeSave, checkLinks, checkPeople, guard }; // what a record brought back is checked with (broughtBack)

  /**
   * A table's records by id, obsolete ones too, as a Map of id → row: one query per PAGE_MAX ids
   * rather than a get() each. `where` keeps only the records it matches.
   */
  async function rowsById(api, table, ids, { where = null, includeObsolete = true } = {}) {
    const wanted = [...new Set(ids.map(String))];
    const found = new Map();
    for (let start = 0; start < wanted.length; start += PAGE_MAX) {
      const batch = wanted.slice(start, start + PAGE_MAX);
      const page = { queryParams: { page: { size: batch.length } } };
      const { data } = await api.resources[table.id].query(page, { ids: batch, where, includeObsolete });
      for (const row of data) found.set(String(row.id), row);
    }
    return found;
  }

  /**
   * Link values come back as { id, label, obsolete }, one batched read per link field. A visitor
   * gets a label only when the linked table's title is theirs to read, and only for the records
   * they reach there (its rows); otherwise { id, label: null }, whether or not the record exists.
   */
  async function withLinks(ctx, api, tables, table, records) {
    await labelPeople(ctx, table, records);
    await guard.hideRollups(ctx, table, tables, records);
    for (const field of table.fields.filter((entry) => entry.type === "link")) {
      const target = tables.find((entry) => entry.id === field.options?.target);
      const ids = [...new Set(records.map((record) => record[field.id]).filter(Boolean))];
      const shown = target && labelled(ctx, target) && (await guard.canRead(ctx, target));
      const found = shown && ids.length ? await rowsById(api, target, ids, { where: await guard.reach(ctx, target) }) : new Map();
      for (const record of records) {
        const id = record[field.id];
        if (!id) continue;
        const row = found.get(String(id));
        if (target && (!shown || (isFenced(ctx) && !row))) {
          record[field.id] = { id: String(id), label: null };
          continue;
        }
        record[field.id] = {
          id: String(id),
          label: row ? String(row[target.titleFieldId] ?? id) : String(id),
          obsolete: !row || Boolean(row[OBSOLETE]),
          missing: !row
        };
      }
    }
    return records;
  }

  /**
   * A page of records. A visitor needs `list`, filters and sorts by readable fields only, reaches
   * only their rows and never obsolete records, and gets readable fields only.
   */
  async function read(ctx, tableIdOrKey, { where = null, sort = [], page = {}, includeObsolete = false } = {}) {
    const { table, tables } = await guard.tableAs(ctx, tableIdOrKey);
    const access = fence(ctx, table, "list");
    const api = await apiFor(ctx, tables, table);
    const size = Math.min(Math.max(Number(page.size) || 50, 1), PAGE_MAX);
    const number = Math.max(Number(page.number) || 1, 1);
    // A calculated field has no column to sort by (D-78), unless it's arithmetic over number fields, which the database
    // works out (`expr`, D-140): the save check refuses the rest in a screen's sort.
    const sorted = sort.filter((entry) => table.fields.some((field) => field.id === entry.field && !isCalculated(field)));
    const ordered = sort.find((entry) => entry.expr) || null;
    const asked = [...planFields(where?.plan), ...sorted.map((entry) => entry.field), ...exprFields(ordered?.expr)];
    await guard.refuseHidden(ctx, table, tables, asked);
    if (access) {
      checkFields(access, table, asked);
      where = rowsWhere(access, where);
      includeObsolete = false;
    }
    where = bothWhere(where, await guard.mineWhere(ctx, table));
    const { keyset, sortParams, pageParams } = pageOf(page, size, number, sorted);
    const result = await api.resources[table.id].query(
      { queryParams: { ...(sortParams.length ? { sort: sortParams } : {}), page: pageParams } },
      { where, includeObsolete, ...(ordered && !keyset ? { order: { expr: ordered.expr, desc: Boolean(ordered.desc) } } : {}) }
    );
    const records = result.data.map((row) => toRecord(table, row)).map((record) => (access ? project(access, record) : record));
    const more = keyset
      ? { page: { size }, next: result.meta?.pagination?.hasMore && records.length ? records.at(-1).id : null }
      : { page: { size, number }, total: result.meta?.pagination?.total ?? null };
    return { records: await withLinks(ctx, api, tables, table, records), ...more };
  }

  /**
   * One record. A visitor needs `get`; a record outside their rows, or obsolete, answers 404. With a transaction and `lock`,
   * read under its row lock until that ends: what's written from it there starts from the record as the last write left it.
   */
  async function get(ctx, tableIdOrKey, id, { includeObsolete = true, txOptions = null, lock = false } = {}) {
    ctx = joined(ctx, txOptions);
    const { table, tables } = await guard.tableAs(ctx, tableIdOrKey);
    const access = fence(ctx, table, "get");
    const api = await apiFor(ctx, tables, table);
    if (lock) await anyapi.lockRecord(api, table, id);
    const where = access ? rowsWhere(access, null) : await guard.mineWhere(ctx, table); // a visitor's rows, a person's own
    const row = where
      ? ((await rowsById(api, table, [id], { where, includeObsolete: access ? false : includeObsolete })).get(String(id)) ?? null)
      : await api.resources[table.id].get({ id: String(id) }, { includeObsolete }).catch((error) => {
        if (error?.subtype === "not_found" || /not found/iu.test(String(error?.message))) return null;
        throw error;
      });
    if (!row) throw new GateError(404, "That record doesn't exist.", { code: "apps_record_not_found" });
    const record = toRecord(table, row);
    const [linked] = await withLinks(ctx, api, tables, table, [access ? project(access, record) : record]);
    return linked;
  }

  /**
   * Records by id as get() reads each, obsolete ones too, in a few queries: a Map of id → record,
   * without the missing. A visitor gets labels only (a listed table's records within its rows,
   * with their title when it's readable), for totals grouped by a link.
   */
  async function getMany(ctx, tableIdOrKey, ids) {
    const { table, tables } = await guard.tableAs(ctx, tableIdOrKey);
    const access = fence(ctx, table);
    const api = await apiFor(ctx, tables, table);
    const rows = [...(await rowsById(api, table, ids, { where: await guard.reach(ctx, table) })).values()];
    if (access) {
      const titled = { ...access, read: new Set(access.read.has(table.titleFieldId) ? [table.titleFieldId] : []) };
      return new Map(rows.map((row) => project(titled, toRecord(table, row))).map((record) => [record.id, record]));
    }
    const records = await withLinks(ctx, api, tables, table, rows.map((row) => toRecord(table, row)));
    return new Map(records.map((record) => [record.id, record]));
  }

  /**
   * Links must point to existing records, obsolete ones too. `known` (target table id → ids found)
   * lets many saves, such as an import's rows, skip reading the same records again. With a visitor's
   * ctx, only to records they reach (the linked table's rows): any other reads as missing.
   */
  async function checkLinks(api, tables, table, values, known = new Map(), ctx = null) {
    for (const field of table.fields.filter((entry) => entry.type === "link" && values[entry.id])) {
      const target = tables.find((entry) => entry.id === field.options?.target);
      const id = String(values[field.id]);
      const reached = async () => (await rowsById(api, target, [id], { where: await guard.reach(ctx, target) })).has(id);
      if (target && !known.get(target.id)?.has(id) && (await reached())) {
        known.set(target.id, (known.get(target.id) || new Set()).add(id));
      }
      if (!target || !known.get(target.id)?.has(id)) {
        const what = target?.label || "record";
        throw new GateError(400, `${field.label}: that ${what} doesn't exist.`, {
          code: "apps_link_value_missing",
          params: { field: field.label, target: what }
        });
      }
    }
  }

  /**
   * A change's audit entry. One a bot or script made names, in its `via`, the person it acted for (from the call, never
   * its input), so an own step later gives the record to them rather than to whoever runs it (D-145, amended 2 Dec).
   */
  const auditRow = (ctx, tableId, recordId, action, changes) => ({
    actor: ctx.actor,
    via: viaOf(ctx),
    tableId,
    recordId: String(recordId),
    action,
    changes
  });

  /**
   * A write's transaction, the audit_events handle's, which AnyAPI joins as its Knex transaction: the change, its audit
   * entry and its notice commit together or not at all, and the files it cleared or wrote go as it ends (fileEndings.js).
   */
  const { withTransaction, filesEnding } = createFileEndings({
    open: (options, work) => auditEvents.withTransaction(options, work),
    removeAll: (ctx, paths) => files.removeAll(ctx, paths)
  });

  /**
   * Writes join the given `txOptions` (from withTransaction: several steps of one button succeed or
   * fail together), or a script run's (ctx.txOptions); otherwise each runs in its own.
   */
  const within = (ctx, given, work) => (given || ctx.txOptions ? work(given || ctx.txOptions) : withTransaction(ctx, work));
  // Open views re-read a table that changed (D-55): the notice goes out when the write commits.
  const dataChanged = (txOptions, ctx, table) => publishIn(txOptions, "apps-data", homeOf(ctx), { tables: [table.id] });
  /**
   * A change's audit entry and notice; a practice copy's change is only added to what the call
   * reports (D-71), as `{ table, id, action, changes }` by field id.
   */
  async function recorded(ctx, table, recordId, action, changes, txOptions) {
    if (ctx.practice) {
      ctx.practice.changes.push({ table: table.id, id: String(recordId), action, changes });
      return;
    }
    await auditEvents.create(auditRow(ctx, table.id, recordId, action, changes), { ...txOptions, returning: "none" });
    await dataChanged(txOptions, ctx, table);
  }

  /** Roll-ups over records just written follow them in the write (rollups.js); open views of their tables re-read. */
  const followed = (ctx, api, tables, table, rows, txOptions) =>
    followRollups({ api, tables, txOptions, changed: (id) => (ctx.practice ? null : dataChanged(txOptions, ctx, { id })) }, table, rows);

  /**
   * What a new record must pass before it's written, for create() and for each row of an import:
   * values by type, the table's rules (`rules`) and links. Returns the values to write; `known` is
   * as for checkLinks.
   */
  async function checkNew(ctx, api, tables, table, input, rules, known) {
    const mine = await guard.owned(ctx, table, input); // a personal table's: the acting person's (D-145)
    const values = cleanRecord(table, await rules(cleanRecord(table, mine, { creating: true })), { creating: true });
    await checkLinks(api, tables, table, values, known, ctx);
    await Promise.all([checkPeople(ctx, table, values), checks.locks.created(ctx, tables, table, values)]); // D-252: links the layer's
    return values;
  }

  /**
   * A visitor needs `create`, writes only `write`, links only to records they reach, and the owner
   * is set to them; they get back only what they may read.
   */
  async function create(ctx, tableIdOrKey, input, { txOptions: given = null } = {}) {
    ctx = joined(ctx, given);
    const { table, tables } = await guard.tableAs(ctx, tableIdOrKey, { forWrite: true });
    const access = fence(ctx, table, "create");
    const api = await apiFor(ctx, tables, table);
    if (access) {
      input = visitorInput(access, table, ctx, input, { creating: true });
      await checkLinks(api, tables, table, cleanRecord(table, input), new Map(), ctx);
    }
    const values = await checkNew(ctx, api, tables, table, input, (cleaned) => beforeSave(ctx, table, "create", cleaned, null, cleanRecord));
    const row = await within(ctx, given, async (txOptions) => {
      // Its sum and count roll-ups start at 0 (rollups.js rollupStarts), written with it and left out of its audit entry.
      const data = { ...values, ...rollupStarts(table) };
      const post = (trx) => api.resources[table.id].post({ data, transaction: trx }, { includeObsolete: true });
      const created = await written(ctx, table, txOptions, post, { api, rows: [values] });
      await recorded(ctx, table, created.id, "create", createdChanges(values), txOptions);
      await followed(ctx, api, tables, table, [[null, created]], txOptions);
      return created;
    });
    return access ? project(access, toRecord(table, row)) : toRecord(table, row);
  }

  /**
   * A visitor changes or marks obsolete only their own live records, never restores one, and gets
   * back only what they may read.
   */
  async function change(ctx, tableIdOrKey, id, input, action, given = null) {
    ctx = joined(ctx, given);
    const { table, tables } = await guard.tableAs(ctx, tableIdOrKey, { forWrite: true });
    if (action === "restore") refuse(ctx);
    const access = fence(ctx, table, action === "obsolete" ? "delete" : "update");
    let values = input;
    const api = await apiFor(ctx, tables, table);
    const row = await within(ctx, given, async (txOptions) => {
      const transaction = txOptions.trx;
      // AnyAPI's get() has no not-found answer: it throws for a missing record, which reads as null here.
      const before = await api.resources[table.id].get({ id: String(id), transaction }, { includeObsolete: true }).catch(() => null);
      if (!before || !(access ? !before[OBSOLETE] && ownsRecord(access, ctx, before) : await guard.reaches(ctx, table, before))) {
        throw new GateError(404, "That record doesn't exist.", { code: "apps_record_not_found" });
      }
      values = guard.keepOwner(table, values, before); // whose it is never changes (D-145)
      // Put away only where the table's rules on putting away let it (D-301): they see the record as it is, and set nothing.
      if (action === "obsolete" && !before[OBSOLETE]) await beforeSave(ctx, table, "markObsolete", {}, before, cleanRecord);
      if (action === "update") {
        const ruled = await beforeSave(ctx, table, "update", values, before, cleanRecord);
        if (ruled !== values) await checkLinks(api, tables, table, (values = ruled), new Map(), ctx);
        // Someone set now is in the home; a person kept as they were (a member who has left) stays.
        await checkPeople(ctx, table, values, before);
      }
      if (action === "restore" && before[OBSOLETE]) values = await broughtBack(restoring, ctx, { api, tables, table }, values, before);
      if (!access && action !== "restore") await checks.locks.check(ctx, tables, table, [{ id, before, values: action === "obsolete" ? null : values }]); // D-252, rules' values too
      const changes = {};
      // Files the change replaced or cleared, removed from Database files once it's in.
      const replaced = [];
      for (const [fieldId, value] of Object.entries(values)) {
        const old = before[fieldId] ?? null;
        if (same(old, value)) continue;
        changes[fieldId] = [old, value];
        if (old?.path && table.fields.some((field) => field.id === fieldId && isFileField(field))) replaced.push(old.path);
      }
      filesEnding(ctx, txOptions)?.cleared.push(...replaced);
      if (!Object.keys(changes).length) return before;
      // A record restored, or a unique value changed, the only live one holding it (the database's, written); a record
      // put away, or kept away, holds none.
      const patch = (trx) => api.resources[table.id].patch({ id: String(id), data: values, transaction: trx }, { includeObsolete: true });
      const live = action !== "obsolete" && !(before[OBSOLETE] && action === "update");
      const after = await written(ctx, table, txOptions, patch, live ? { api, rows: [{ ...before, ...values }], before: [before] } : null);
      await recorded(ctx, table, id, action, action === "update" ? changes : {}, txOptions);
      await followed(ctx, api, tables, table, [[before, after]], txOptions);
      return after;
    });
    return access ? project(access, toRecord(table, row)) : toRecord(table, row);
  }

  async function update(ctx, tableIdOrKey, id, input, { txOptions = null } = {}) {
    ctx = joined(ctx, txOptions);
    const { table, tables } = await guard.tableAs(ctx, tableIdOrKey, { forWrite: true });
    const access = fence(ctx, table, "update");
    const values = cleanRecord(table, access ? visitorInput(access, table, ctx, input) : input);
    await checkLinks(await apiFor(ctx, tables, table), tables, table, values, new Map(), ctx);
    return change(ctx, table.id, id, values, "update", txOptions);
  }

  /** Nothing is ever deleted: obsolete records are hidden, kept, and can come back. */
  const markObsolete = (ctx, tableIdOrKey, id, { txOptions = null } = {}) =>
    change(ctx, tableIdOrKey, id, { [OBSOLETE]: new Date().toISOString() }, "obsolete", txOptions);
  const restore = (ctx, tableIdOrKey, id, { txOptions = null } = {}) =>
    change(ctx, tableIdOrKey, id, { [OBSOLETE]: null }, "restore", txOptions);

  /**
   * A record's changes, newest first, HISTORY_PAGE at a time: `before` (an entry id) gives the page older than it, and
   * `more` says there are older ones. Read by the record index (workspace_id, table_id, record_id, id DESC). A bot's or
   * script's change names the person it was for and a script's its app (auditReads.js nameHistory).
   */
  async function history(ctx, tableIdOrKey, id, { before = null } = {}) {
    refuse(ctx);
    const filters = { recordId: String(id), ...(pageBefore(before, "a change") ? { beforeId: String(before) } : {}) }; // else 400
    const { table } = await guard.tableAs(ctx, tableIdOrKey);
    if (isPersonal(table)) await get(ctx, table.id, id); // someone else's record answers 404
    const events = await newestAudits({ ...filters, tableId: table.id }, HISTORY_PAGE + 1, ctx.options);
    return { events: await nameHistory(ctx, events.slice(0, HISTORY_PAGE)), more: events.length > HISTORY_PAGE };
  }

  /**
   * Who added each of a table's records given (`ids`): the person who made it, or whom a bot or script made it for, as a
   * Map of record id → { id, name }, without those no person made. Two statements however many there are (D-311: a bot's
   * card of many records says whose they are). A draft's practice records have no trail, so none is named.
   */
  async function makers(ctx, tableIdOrKey, ids) {
    refuse(ctx);
    const { table } = await guard.tableAs(ctx, tableIdOrKey);
    if (ctx.practice || !ids.length) return new Map();
    const made = await repository.recordMakers(table.id, ids, ctx.options);
    const named = made.size ? await people.names([...new Set(made.values())], ctx.options) : new Map();
    return new Map([...made].map(([id, person]) => [id, { id: person, name: named.get(person) ?? "Someone" }]));
  }

  // Grouped totals, at most TOTALS_GROUPS groups, `capped` past them (totalsRead.js, D-164 amended 2026-12-12).
  const totalsListed = createTotalsRead({ guard, fencedWhere, apiFor, calculatedMeasure });
  /** Those groups as a list, as a script's records.totals saved before all and page answers them (scripts.js). */
  const totals = async (...asked) => (await totalsListed(...asked)).totals;

  /** One figure across a table's matching records, whatever the groups: how many, and the sum or average. */
  async function grandTotal(ctx, tableIdOrKey, { where = null, measure = "count", field = null } = {}) {
    const { table, tables } = await guard.tableAs(ctx, tableIdOrKey);
    await guard.refuseHidden(ctx, table, tables, [...planFields(where?.plan), measure === "count" ? null : field]);
    where = bothWhere(fencedWhere(ctx, table, where, [measure === "count" ? null : field]), await guard.mineWhere(ctx, table));
    const api = await apiFor(ctx, tables, table);
    if (measure !== "count" && isCalculated(table.fields.find((entry) => entry.id === field))) {
      const [all = { count: 0 }] = await calculatedMeasure(api, table, where, measure, field, null);
      return { count: all.count, ...(all.total !== undefined ? { total: all.total } : {}) };
    }
    const row = (await api.resources[table.id].aggregate({ measures: measuresOf(measure, field) }, { where })).data?.[0];
    return { count: Number(row?.count ?? 0), ...(row?.total !== undefined && row?.total !== null ? { total: Number(row.total) } : {}) };
  }

  /** A totals' `where` for a visitor: `list`, readable fields only (with `fields`), and their rows. */
  function fencedWhere(ctx, table, where, fields) {
    const access = fence(ctx, table, "list");
    if (!access) return where;
    checkFields(access, table, [...planFields(where?.plan), ...fields]);
    return rowsWhere(access, where);
  }

  /** How many live (not obsolete) records a table has. */
  async function count(ctx, tableIdOrKey) {
    refuse(ctx);
    const { table } = await guard.tableAs(ctx, tableIdOrKey);
    const api = await anyapi.instanceFor(homeOf(ctx), [table]);
    const result = await api.resources[table.id].aggregate({ measures: { count: { count: "*" } } }, { where: await guard.mineWhere(ctx, table) });
    return Number(result.data?.[0]?.count ?? 0);
  }

  /**
   * How many live records each of `tables` (the home's, as the registry gives them) has, as count() counts one, in one
   * statement however many tables: a Map of table id → count, without the tables the ctx may not read.
   */
  async function counts(ctx, tables) {
    refuse(ctx);
    const readable = (await Promise.all(tables.map(async (table) => ((await guard.can(ctx, table, "read")) ? table : null)))).filter(Boolean);
    const wheres = new Map(await Promise.all(readable.map(async (table) => [table.id, await guard.mineWhere(ctx, table)])));
    return anyapi.liveCounts(await anyapi.instanceFor(homeOf(ctx), readable), readable, wheres);
  }

  /**
   * A table's records, obsolete ones too, whose title (trimmed and lowercased) is one of `texts`
   * (lowercased): a query per PAGE_MAX texts, and another page while the first's total says more
   * match, as several records may share a title (never an empty page after a full one). Within the
   * linked table's rows for a visitor's ctx, as rowsById.
   */
  async function rowsTitled(ctx, api, table, texts) {
    const found = new Map();
    if (!table.titleFieldId) return found;
    for (let start = 0; start < texts.length; start += PAGE_MAX) {
      const titled = {
        plan: { kind: "in", field: { name: table.titleFieldId, lower: true, trim: true }, value: "texts" },
        variables: { texts: "dyn" },
        values: { texts: texts.slice(start, start + PAGE_MAX) }
      };
      const where = bothWhere(titled, await guard.reach(ctx, table));
      for (let number = 1; ; number += 1) {
        const page = { queryParams: { page: { size: PAGE_MAX, number } } };
        const { data, meta } = await api.resources[table.id].query(page, { where, includeObsolete: true });
        for (const row of data) found.set(String(row.id), row);
        if (data.length < PAGE_MAX || number * PAGE_MAX >= (meta?.pagination?.total ?? Infinity)) break;
      }
    }
    return found;
  }

  /**
   * Titles of the records that an import's link columns point to, lowercased, to their ids; and
   * every id read (target table id → ids), so the rows' links are checked without reading again.
   * Only the records the sheet names are read, whatever the linked table holds: those whose title
   * is a cell's text (as fromSheet matches it), then those whose id is a text no title matched.
   */
  async function linkTitles(ctx, api, tables, table, rows) {
    const titles = new Map();
    const known = new Map();
    for (const field of table.fields.filter((entry) => entry.type === "link")) {
      const target = tables.find((entry) => entry.id === field.options?.target);
      const texts = [...new Set(rows.map((row) => String(row?.[field.id] ?? "").trim()).filter(Boolean))];
      const byTitle = new Map();
      titles.set(field.id, byTitle);
      if (!target || !texts.length) continue;
      const ids = known.get(target.id) || new Set();
      known.set(target.id, ids);
      const lowered = [...new Set(texts.map((text) => text.toLowerCase()))];
      for (const [id, row] of await rowsTitled(ctx, api, target, lowered)) {
        ids.add(id);
        const title = String(row[target.titleFieldId] ?? "").trim().toLowerCase();
        if (title) byTitle.set(title, [...(byTitle.get(title) || []), id]);
      }
      const untitled = texts.filter((text) => !byTitle.has(text.toLowerCase()));
      for (const id of (await rowsById(api, target, untitled, { where: await guard.reach(ctx, target) })).keys()) ids.add(id);
    }
    return { titles, known };
  }

  /**
   * Adds a spreadsheet's rows (keyed by field id), a whole file of up to IMPORT_MAX, in one transaction: every row is
   * checked, and if any fails (or `dryRun`), nothing is written; empty lines are skipped. Errors name the sheet row
   * (`firstRow` is the first one's number). Each record gets its own audit entry, via { kind: "import", file }.
   *
   * Each row gets create()'s checks (values by type, the table's rules, links) before
   * anything is written, then the records go in with their audit entries written together, so the
   * cost per row is AnyAPI's own insert and a dry run writes nothing at all.
   */
  async function importRecords(ctx, tableIdOrKey, rows, { dryRun = false, firstRow = 2 } = {}) {
    refuse(ctx);
    const { table, tables } = await guard.tableAs(ctx, tableIdOrKey, { forWrite: true });
    if (!Array.isArray(rows) || !rows.length) throw new GateError(400, "There are no rows to import.", { code: "apps_import_empty" });
    if (rows.length > IMPORT_MAX) {
      throw new GateError(400, `An import takes at most ${IMPORT_MAX.toLocaleString("en")} rows: split the file into smaller ones.`, {
        code: "apps_import_too_many",
        params: { max: IMPORT_MAX }
      });
    }
    const api = await anyapi.instanceFor(homeOf(ctx), tables);
    const { titles, known } = await linkTitles(ctx, api, tables, table, rows);
    // A person column names members as exported (two reads, whatever the rows).
    const members = table.fields.some((field) => field.type === "person") ? await membersByName(ctx) : new Map();
    const rules = await beforeSaveEach(ctx, table, "create", cleanRecord);
    const errors = [];
    const checked = [];
    // Each checked record's row in the sheet.
    const rowOf = [];
    try {
      for (const [index, row] of rows.entries()) {
        try {
          const input = fromSheet(table, row, titles, members);
          if (!Object.keys(input).length) continue; // an empty line
          checked.push(await checkNew(ctx, api, tables, table, input, (cleaned) => rules.apply(cleaned, null), known));
          rowOf.push(firstRow + index);
        } catch (error) {
          if (!(error instanceof GateError)) throw error;
          errors.push({ row: firstRow + index, message: error.message });
          if (errors.length >= 20) break;
        }
      }
    } finally {
      await rules.flush(); // the rules' runs are recorded together, a failed or dry-run import's too
    }
    // A unique value or one-to-one link's target once among the rows, and not one a live record already holds (D-130).
    for (const { index, error } of await uniqueTakenIn(api, table, checked)) {
      errors.push({ row: rowOf[index], message: error.message });
    }
    errors.sort((a, b) => a.row - b.row).splice(20);
    if (dryRun || errors.length || !checked.length) return { imported: 0, errors };
    await withTransaction(ctx, async (txOptions) => {
      // One insert per chunk of rows, answering their ids in the rows' order; each record's sum and count roll-ups start at 0.
      // A record added since the rows were checked gets in first: the database refuses the import (written).
      const starts = rollupStarts(table);
      const { data: created } = await written(ctx, table, txOptions, (trx) => api.resources[table.id].postMany(
        { data: checked.map((values) => ({ ...values, ...starts })), returning: "minimal", transaction: trx },
        { includeObsolete: true }
      ));
      const audits = checked.map((values, index) => auditRow(ctx, table.id, created[index].id, "create", createdChanges(values)));
      await auditEvents.createMany(audits, { ...txOptions, returning: "none" }); // at most IMPORT_MAX rows, an insert per chunk
      await dataChanged(txOptions, ctx, table);
      await followed(ctx, api, tables, table, checked.map((values) => [null, values]), txOptions);
    });
    return { imported: checked.length, errors };
  }

  const reads = { guard, apiFor, linkTitles, membersByName, rowsById };
  const checks = { checkLinks, checkPeople, checkNew, uniqueTakenIn, beforeSaveEach, locks: createLayerLocks({ apiFor, toRecord }) };
  const writes = { withTransaction, within, written, patchedMany, auditEvents, auditRow, dataChanged, followed, toRecord, createdChanges };
  const { createMany, updateMany, markObsoleteMany } = createManyRecords({ reads, checks, writes: { ...writes, filesEnding } });
  return Object.freeze({
    read,
    get,
    getMany,
    create,
    update,
    markObsolete,
    restore,
    history,
    makers,
    totals,
    // Those as { totals, capped }: capped when there were more groups than TOTALS_GROUPS (a screen's, D-164 amended
    // 2026-12-12); with `page` and `pages`, those pages of them, capped when more follow (a script's records.totals).
    totalsListed,
    // How often each group runs out (D-164), held as a list is.
    every: createEveryRead({ guard, fencedWhere, apiFor, anyapi, planFields }),
    grandTotal,
    count,
    counts,
    activity,
    actors,
    // Those, saying `more` past the first 1,000 (the Activity filter's).
    actorsListed,
    importRecords,
    createMany,
    updateMany,
    markObsoleteMany,
    changeRecords: createChangeRecords({ reads, checks, writes }),
    attachFile: files.attach,
    makeDocument: files.document,
    recordFile: files.fileOf,
    recordFileText: files.textOf,
    related: relatedRecords.related,
    tableFor,
    canReach: guard.can,
    // A table of the call's home as the ctx may reach it, to read or (`forWrite`) change: a private one it may not, 403
    // apps_table_private, asked before work that comes ahead of the gate's own (an upload read before it's set).
    tableAs: guard.tableAs,
    // An app's data moved with a new version of it (D-169): fills and copies, all or nothing, held to the fences.
    upgrade: gateUpgrades({
      registry, repository, guard, apiFor, withTransaction, auditEvents, auditRow, dataChanged, followed, uniqueTakenIn
    }),
    withTransaction
  });
}
