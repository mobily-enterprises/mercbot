// readable-check: allow no-transaction-reader - infrastructure: AnyAPI writes a home's runtime tables (no table resource describes them) in the transaction the audit_events handle opened, which it takes as its own Knex transaction, as the data gate's own writes do
import { PAGE_MAX, homeToday, isFileField, isWorkedOut } from "../shared/index.js";
import { PREVIOUS_KEY, cadenceOf, isDone, movedOn } from "../shared/repeats.js";
import { OBSOLETE } from "./anyapi.js";
import { rollupStarts } from "./rollups.js";

// The data gate's keeper of repeating tables (D-334, shared/repeats.js). Every write that changes records (a form, a
// button, a script, a bot, a sheet of changes) hands its records as they were and are to `followed`, in the write's own
// transaction: a record that has become done gets its next one, made there too, and one done no longer has the next
// one it made put away, unless someone has changed that one since (its trail holds an update) or it is gone already.
// A record done again while its next one is still there makes no second one. The cost is the write's, not its records':
// the next ones are read, made and put away together.

/** A table's Previous field, the link from each next record to the record it follows; null without one. */
const previousOf = (table) => table.fields.find((field) => !field.obsolete && field.key === PREVIOUS_KEY && field.type === "link") ?? null;

/**
 * The dates the table's choice fields stamp as they reach a value (their moves' `stamp`), which a next record starts
 * without, as one made new does.
 */
const stampedIds = (table) => new Set(table.fields.flatMap((field) => Object.values(field.options?.moves?.stamp ?? {})));

/**
 * The next record's values after `row`, a record just done that was `before`, by field id: its date moved on, done as
 * the record was before it was done (unticked, or "To do"), its own values but for the dates moves stamp, unique values,
 * files and fields worked out, and its Previous field naming `row`. Null when the record's own fields say no number or
 * unit to repeat by.
 */
function nextValues(table, repeat, previous, [before, row]) {
  const cadence = cadenceOf(repeat, row);
  if (!cadence) return null;
  const dateField = table.fields.find((field) => field.id === repeat.date);
  const from = row[repeat.date] || (dateField?.type === "date" ? homeToday() : new Date().toISOString());
  const stamped = stampedIds(table);
  const values = {};
  for (const field of table.fields) {
    if (field.obsolete || isWorkedOut(field) || isFileField(field) || field.options?.unique || stamped.has(field.id)) continue;
    values[field.id] = row[field.id] ?? null;
  }
  values[repeat.done.field] = before[repeat.done.field] ?? (repeat.done.value === true ? false : null);
  values[repeat.date] = movedOn(from, cadence.every, cadence.unit);
  values[previous.id] = String(row.id);
  return values;
}

/**
 * @param {object} dependencies the data gate's own
 * @param {import("@jskit-ai/resource-runtime/server/types").ResourceHandle} dependencies.auditEvents
 * @param {Function} dependencies.auditRow a change's audit entry (dataGate.js)
 * @param {(values: object) => object} dependencies.createdChanges a new record's audit changes
 * @param {(txOptions: object, ctx: object, table: object) => Promise<void>} dependencies.dataChanged the table's notice
 * @param {{ numbered: Function }} dependencies.sequences new records' numbers (sequences.js)
 * @param {(ctx: object, api: object, tables: object[], table: object, rows: Array<[object | null, object]>, txOptions: object)
 *   => Promise<void>} dependencies.rolledUp the roll-ups following records written (rollups.js)
 */
export function createRepeats({ auditEvents, auditRow, createdChanges, dataChanged, sequences, rolledUp }) {
  /** The changes' audit entries and notice, or a practice copy's own note of them (dataGate.js recorded()). */
  async function recordedAll(ctx, table, entries, txOptions) {
    if (ctx.practice) {
      for (const { id, action, changes } of entries) ctx.practice.changes.push({ table: table.id, id: String(id), action, changes });
      return;
    }
    await auditEvents.createMany(entries.map(({ id, action, changes }) => auditRow(ctx, table.id, id, action, changes)), { ...txOptions, returning: "none" });
    await dataChanged(txOptions, ctx, table);
  }

  /** The live records whose Previous field is one of `ids`, a query per PAGE_MAX ids. */
  async function nextsOf(api, table, previous, ids, txOptions) {
    const found = [];
    for (let start = 0; start < ids.length; start += PAGE_MAX) {
      const batch = ids.slice(start, start + PAGE_MAX);
      const where = { plan: { kind: "in", field: { name: previous.id }, value: "ids" }, variables: { ids: "dyn" }, values: { ids: batch } };
      const params = { queryParams: { page: { size: PAGE_MAX } }, transaction: txOptions.trx };
      found.push(...(await api.resources[table.id].query(params, { where })).data);
    }
    return found;
  }

  /** Of `rows`, the records nobody has changed since they were made: their trail holds no update (a copy's notes none). */
  async function untouched(ctx, table, rows, txOptions) {
    const ids = rows.map((row) => String(row.id));
    const filters = { tableId: table.id, recordIds: ids, actions: ["update"] };
    const changed = ctx.practice
      ? ctx.practice.changes.filter((entry) => entry.table === table.id && entry.action === "update").map((entry) => entry.id)
      : (await auditEvents.queryAll({ filters, fields: ["recordId"] }, txOptions)).map((entry) => String(entry.recordId));
    const touched = new Set(changed);
    return rows.filter((row) => !touched.has(String(row.id)));
  }

  /** The next records of `done` (`[before, after]`), records just done that have no live next one yet, made in the write. */
  async function makeNext(ctx, api, tables, table, previous, done, txOptions) {
    const nexts = await nextsOf(api, table, previous, done.map(([, row]) => String(row.id)), txOptions);
    const have = new Set(nexts.map((row) => String(row[previous.id])));
    const lacking = done.filter(([, row]) => !have.has(String(row.id)));
    const wanted = lacking.map((pair) => nextValues(table, table.repeat, previous, pair)).filter(Boolean);
    if (!wanted.length) return;
    const numbered = await sequences.numbered(table, wanted, ctx.practice, txOptions);
    const starts = rollupStarts(table);
    const data = numbered.map((values) => ({ ...values, ...starts }));
    const posted = { data, returning: "minimal", transaction: txOptions.trx };
    const { data: created } = await api.resources[table.id].postMany(posted, { includeObsolete: true });
    const rows = data.map((values, index) => ({ ...values, id: created[index].id }));
    const entries = rows.map((row, index) => ({ id: row.id, action: "create", changes: createdChanges(numbered[index]) }));
    await recordedAll(ctx, table, entries, txOptions);
    await rolledUp(ctx, api, tables, table, rows.map((row) => [null, row]), txOptions);
  }

  /** The untouched next records of `undone`, records done no longer, put away in the write. */
  async function putAwayNext(ctx, api, tables, table, previous, undone, txOptions) {
    const found = await nextsOf(api, table, previous, undone.map((row) => String(row.id)), txOptions);
    const nexts = await untouched(ctx, table, found, txOptions);
    if (!nexts.length) return;
    const at = new Date().toISOString();
    await api.resources[table.id].patchMany(
      { data: nexts.map((row) => ({ id: String(row.id), [OBSOLETE]: at })), transaction: txOptions.trx },
      { includeObsolete: true }
    );
    await recordedAll(ctx, table, nexts.map((row) => ({ id: row.id, action: "obsolete", changes: {} })), txOptions);
    await rolledUp(ctx, api, tables, table, nexts.map((row) => [row, { ...row, [OBSOLETE]: at }]), txOptions);
  }

  /**
   * What `rows` (each `[before, after]`, a write's records as they were and are; `before` null for a new one) make of
   * `table`'s repeat, in `txOptions`' transaction: the next records of those just done, and the next ones of those undone
   * put away. A live record only: one put away or brought back keeps its next records as they are.
   */
  async function followed(ctx, api, tables, table, rows, txOptions) {
    const previous = table.repeat ? previousOf(table) : null;
    if (!previous) return;
    const changed = rows.filter(([before, after]) => before && after && !before[OBSOLETE] && !after[OBSOLETE]);
    const done = changed.filter(([before, after]) => !isDone(table.repeat, before) && isDone(table.repeat, after));
    const undone = changed.filter(([before, after]) => isDone(table.repeat, before) && !isDone(table.repeat, after));
    if (done.length) await makeNext(ctx, api, tables, table, previous, done, txOptions);
    if (undone.length) await putAwayNext(ctx, api, tables, table, previous, undone.map(([, after]) => after), txOptions);
  }

  return Object.freeze({
    followed
  });
}
