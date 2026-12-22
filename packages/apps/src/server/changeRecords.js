// readable-check: allow no-transaction-reader - infrastructure: AnyAPI writes a home's runtime tables (no table resource describes them) in the transaction the audit_events handle opened, which it takes as its own Knex transaction, as the data gate's own writes do
import { IMPORT_LIMITS } from "../shared/sheetColumns.js";
import { OBSOLETE } from "./anyapi.js";
import { fromSheet } from "./sheetInput.js";
import { GateError, cleanRecord } from "./validate.js";
import { refuse } from "./visitorAccess.js";

// A file goes in whole, in one call and one transaction, as an import does (decision of 2026-12-12): a row refused
// anywhere leaves every record as it was.
const ROWS_MAX = IMPORT_LIMITS.rows;
// A change's values against the record's: the same when they read alike (the data gate's update and manyRecords.js's
// updateMany compare them so too).
export const same = (old, value) => JSON.stringify(old ?? null) === JSON.stringify(value ?? null);

/**
 * The data gate's changeRecords (dataGate.js), from the gate's own parts.
 * @param {object} dependencies the gate's own
 * @param {{ guard: { tableAs: Function, reaches: Function, keepOwner: Function }, apiFor: Function, linkTitles: Function,
 *   membersByName: Function, rowsById: Function }} dependencies.reads the record store in a ctx's transaction, the rows'
 *   link titles and the ids they read, the home's members by name, and records by id
 * @param {{ checkLinks: Function, checkPeople: Function, uniqueTakenIn: Function, beforeSaveEach: Function,
 *   locks: { check: Function } }} dependencies.checks a save's checks, the table's rules read once for many saves, and the
 *   layers' locks (layerLocks.js)
 * @param {{ withTransaction: Function, auditEvents: import("@jskit-ai/resource-runtime/server/types").ResourceHandle,
 *   auditRow: Function, dataChanged: Function, followed: Function, patchedMany: Function }} dependencies.writes the
 *   write's transaction, its audit entries, its notice, the roll-ups that follow it, and the changes the database may
 *   refuse (dataGate.js patchedMany, which holds fields unique together and ranges that may not overlap first)
 */
export function createChangeRecords({ reads, checks, writes: store }) {
  const { guard, apiFor, linkTitles, membersByName, rowsById } = reads;
  const { checkLinks, checkPeople, uniqueTakenIn, beforeSaveEach, locks } = checks;
  const { withTransaction, auditEvents, auditRow, dataChanged, followed } = store;

  /**
   * Changes a spreadsheet's records, a whole file of up to ROWS_MAX, in one transaction (the bots' bulk changes): each
   * row is `{ id, values, obsolete }`, its values keyed by field id as an import's are, and only the cells it holds
   * change (an empty one leaves its field as it is); `obsolete` marks the record obsolete instead. Every row gets
   * update()'s or markObsolete()'s own checks; if any fails (or `dryRun`), the transaction is rolled back and nothing is
   * written, so a dry run checks everything a write would. Errors name the sheet row (`firstRow` is the first one's
   * number). Each change has its own audit entry.
   *
   * As an import's, the cost is the rows' and not a single change's times the rows: the records, their links and the
   * table's rules are read once for them all, their rules run against the records as they were, and the changes and
   * their audit entries are written together.
   */
  return async function changeRecords(ctx, tableIdOrKey, rows, { dryRun = false, firstRow = 2 } = {}) {
    refuse(ctx);
    const { table, tables } = await guard.tableAs(ctx, tableIdOrKey, { forWrite: true });
    if (!Array.isArray(rows) || !rows.length) throw new GateError(400, "There are no rows to change.", { code: "apps_import_empty" });
    if (rows.length > ROWS_MAX) {
      throw new GateError(400, `A change of many records takes at most ${ROWS_MAX.toLocaleString("en")} rows: split the file into smaller ones.`, {
        code: "apps_import_too_many",
        params: { max: ROWS_MAX }
      });
    }
    const errors = [];
    const done = { changed: 0, obsolete: 0 };
    const rolledBack = new Error("rolled back");
    try {
      await withTransaction(ctx, async (txOptions) => {
        // Reads, rules and writes in this transaction, as a single change's are.
        const inTx = ctx.txOptions ? ctx : { ...ctx, txOptions };
        const api = await apiFor(inTx, tables, table);
        // The rows' link titles and people, read once for them all.
        const changing = rows.filter((row) => !row.obsolete).map((row) => row.values || {});
        const none = { titles: new Map(), known: new Map() };
        const { titles, known } = changing.length ? await linkTitles(inTx, api, tables, table, changing) : none;
        const members = table.fields.some((field) => field.type === "person") ? await membersByName(inTx) : new Map();
        const befores = await rowsById(api, table, rows.map((row) => String(row.id ?? "")));
        const rules = changing.length ? await beforeSaveEach(inTx, table, "update", cleanRecord) : null;
        // The table's rules on putting away (D-301), for the rows that put a record away.
        const putAway = rows.some((row) => row.obsolete) ? await beforeSaveEach(inTx, table, "markObsolete", cleanRecord) : null;
        // Each row's change as it'll be written, with its sheet row: { index, id, action, before, values, changes }.
        const writes = [];
        try {
          for (const [index, row] of rows.entries()) {
            if (errors.length >= 20) break;
            try {
              const write = await checked(inTx, api, table, tables, row, befores, { titles, known, members, rules, putAway });
              if (!write) continue; // nothing to change on this line
              writes.push({ index, ...write });
            } catch (error) {
              if (!(error instanceof GateError)) throw error;
              errors.push({ row: firstRow + index, message: error.message });
            }
          }
        } finally {
          await rules?.flush(); // the rules' runs are recorded together
          await putAway?.flush();
        }
        // A linked record's layer fields change only through its layer (D-252), a put-away one too: refused for the call.
        await locks.check(inTx, tables, table, writes.map(({ id, action, before, values }) => ({ id, before, values: action === "obsolete" ? null : values })));
        // A one-to-one link or unique value held by one record at most, once the changes are in (a record kept obsolete
        // isn't checked, as a single change doesn't check it).
        const live = writes.filter((write) => write.action === "update" && !write.before[OBSOLETE]);
        const merged = live.map((write) => ({ ...write.before, ...write.values }));
        const before = live.map((write) => write.before);
        for (const { index, error } of await uniqueTakenIn(api, table, merged, txOptions, { before })) {
          errors.push({ row: firstRow + live[index].index, message: error.message });
        }
        errors.sort((a, b) => a.row - b.row).splice(20);
        for (const write of writes) done[write.action === "obsolete" ? "obsolete" : "changed"] += 1;
        if (dryRun || errors.length) throw rolledBack;
        const written = writes.filter((write) => Object.keys(write.changes).length);
        if (!written.length) return;
        // A record changed since the rows were checked gets in first: the database refuses the file (patchedMany). Its
        // fields unique together are held under their locks, and the live records' ranges that may not overlap held to
        // the others' (D-334), the whole file refused by the first.
        const data = written.map(({ id, values }) => ({ id, ...values }));
        await store.patchedMany(ctx, api, table, txOptions, data, { api, rows: merged, before });
        const audits = written.map((write) => auditRow(ctx, table.id, write.id, write.action, write.action === "update" ? write.changes : {}));
        await auditEvents.createMany(audits, { ...txOptions, returning: "none" }); // at most ROWS_MAX rows, an insert per chunk
        await dataChanged(txOptions, ctx, table);
        await followed(ctx, api, tables, table, written.map(({ before, values }) => [before, { ...before, ...values }]), txOptions);
      });
    } catch (error) {
      if (error !== rolledBack) throw error;
      return { changed: 0, obsolete: 0, checked: errors.length ? 0 : done.changed + done.obsolete, errors };
    }
    return { ...done, errors: [] };
  };

  /**
   * One row's change, checked as update() or markObsolete() checks a single one (its values by type and its links, the
   * record there and reached, whose it is kept, the table's rules, the people it names), or null for an empty line.
   */
  async function checked(ctx, api, table, tables, row, befores, { titles, known, members, rules, putAway }) {
    const id = String(row.id ?? "");
    let values = { [OBSOLETE]: new Date().toISOString() };
    if (!row.obsolete) {
      const input = fromSheet(table, row.values, titles, members);
      if (!Object.keys(input).length) return null;
      values = cleanRecord(table, input);
      await checkLinks(api, tables, table, values, known, ctx);
    }
    const before = befores.get(id);
    if (!before || !(await guard.reaches(ctx, table, before))) {
      throw new GateError(404, "That record doesn't exist.", { code: "apps_record_not_found" });
    }
    values = guard.keepOwner(table, values, before); // whose it is never changes (D-145)
    if (!row.obsolete) {
      const ruled = await rules.apply(values, before);
      if (ruled !== values) await checkLinks(api, tables, table, (values = ruled), known, ctx);
      await checkPeople(ctx, table, values, before);
    } else if (!before[OBSOLETE]) {
      await putAway.apply({}, before);
    }
    const changes = Object.fromEntries(Object.entries(values)
      .filter(([fieldId, value]) => !same(before[fieldId], value))
      .map(([fieldId, value]) => [fieldId, [before[fieldId] ?? null, value]]));
    return { id, action: row.obsolete ? "obsolete" : "update", before, values, changes };
  }
}
