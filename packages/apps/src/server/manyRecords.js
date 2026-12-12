// readable-check: allow no-transaction-reader - infrastructure: AnyAPI writes a home's runtime tables (no table resource describes them) in the transaction the audit_events handle opened, which it takes as its own Knex transaction, as the data gate's own writes do
import { isFileField } from "../shared/index.js";
import { OBSOLETE } from "./anyapi.js";
import { same } from "./changeRecords.js";
import { rollupStarts } from "./rollups.js";
import { GateError, cleanRecord } from "./validate.js";
import { refuse } from "./visitorAccess.js";

// The most records one call makes, changes or puts away: a page of a list's.
export const MANY_MAX = 100;

/**
 * The data gate's createMany, updateMany and markObsoleteMany (dataGate.js), a script's records.createMany,
 * records.updateMany and records.markObsoleteMany (D-223): several records of one table made, changed or put away in one
 * call, each with the checks a single create(), update() or markObsolete() gives it, all or none, in the caller's
 * transaction when it has one (a script run's, D-200).
 * The cost is the records' own, not a single write's times them: their links read once for them all, the table's rules
 * read once, one insert or update, their audit entries written together, one notice. A draft's practice copy (D-71)
 * notes its changes for the call, as single writes do. Not a visitor's, as an import isn't.
 * @param {object} dependencies the gate's own
 * @param {{ guard: object, apiFor: Function, rowsById: Function }} dependencies.reads
 * @param {{ checkNew: Function, checkLinks: Function, checkPeople: Function, uniqueTakenIn: Function,
 *   beforeSaveEach: Function, locks: { check: Function } }} dependencies.checks (locks: the layers' locks, layerLocks.js)
 * @param {{ within: Function, auditEvents: object, auditRow: Function, dataChanged: Function, followed: Function,
 *   toRecord: Function, createdChanges: Function, filesEnding: Function }} dependencies.writes (filesEnding: the files a
 *   transaction removes as it ends, fileEndings.js)
 */
export function createManyRecords({ reads, checks, writes }) {
  const { guard, apiFor, rowsById } = reads;
  const { checkNew, checkLinks, checkPeople, uniqueTakenIn, beforeSaveEach, locks } = checks;
  const { within, auditEvents, auditRow, dataChanged, followed, toRecord, createdChanges, filesEnding } = writes;

  const tooMany = (count) => {
    if (count > MANY_MAX) {
      throw new GateError(400, `At most ${MANY_MAX} records at a time.`, { code: "apps_many_too_many", params: { max: MANY_MAX } });
    }
  };

  /** The changes' audit entries and notice, or a practice copy's own note of them (dataGate.js recorded()). */
  async function recordedAll(ctx, table, entries, txOptions) {
    if (ctx.practice) {
      for (const { id, action, changes } of entries) ctx.practice.changes.push({ table: table.id, id: String(id), action, changes });
      return;
    }
    await auditEvents.createMany(entries.map(({ id, action, changes }) => auditRow(ctx, table.id, id, action, changes)), { ...txOptions, returning: "none" });
    await dataChanged(txOptions, ctx, table);
  }

  /** The records the inputs' link fields point to that the ctx reaches, read once per linked table: target id → ids. */
  async function linkedOf(ctx, api, tables, table, inputs) {
    const known = new Map();
    for (const field of table.fields.filter((entry) => entry.type === "link" && !entry.obsolete)) {
      const target = tables.find((entry) => entry.id === field.options?.target);
      const given = inputs.map((input) => input?.[field.key] ?? input?.[field.id]);
      const ids = [...new Set(given.filter((id) => id !== undefined && id !== null && id !== "").map(String))];
      if (!target || !ids.length) continue;
      const found = await rowsById(api, target, ids, { where: await guard.reach(ctx, target) });
      known.set(target.id, new Set([...(known.get(target.id) || []), ...found.keys()]));
    }
    return known;
  }

  /** Makes `inputs` (each a create()'s values) in `table`, all or none; answers the records in their order. */
  async function createMany(ctx, tableIdOrKey, inputs) {
    refuse(ctx);
    if (!Array.isArray(inputs)) throw new GateError(400, "createMany takes a list of records' values.", { code: "apps_many_list" });
    tooMany(inputs.length);
    const { table, tables } = await guard.tableAs(ctx, tableIdOrKey, { forWrite: true });
    if (!inputs.length) return [];
    const api = await apiFor(ctx, tables, table);
    const known = await linkedOf(ctx, api, tables, table, inputs);
    const rules = await beforeSaveEach(ctx, table, "create", cleanRecord);
    const checked = [];
    try {
      const ruled = (cleaned) => rules.apply(cleaned, null);
      for (const input of inputs) checked.push(await checkNew(ctx, api, tables, table, input || {}, ruled, known));
    } finally {
      await rules.flush(); // the rules' runs are recorded together
    }
    const made = await within(ctx, null, async (txOptions) => {
      const [taken] = await uniqueTakenIn(ctx, api, table, checked, txOptions);
      if (taken) throw taken.error;
      // Each new record's sum and count roll-ups start at 0 (rollups.js rollupStarts).
      const starts = rollupStarts(table);
      const data = checked.map((values) => ({ ...values, ...starts }));
      const { data: created } = await api.resources[table.id].postMany(
        { data, returning: "minimal", transaction: txOptions.trx },
        { includeObsolete: true }
      );
      const rows = data.map((values, index) => ({ ...values, id: created[index].id }));
      await recordedAll(ctx, table, rows.map((row, index) => ({ id: row.id, action: "create", changes: createdChanges(checked[index]) })), txOptions);
      await followed(ctx, api, tables, table, rows.map((row) => [null, row]), txOptions);
      return rows;
    });
    return made.map((row) => toRecord(table, row));
  }

  /**
   * Changes records of `table`, each `{ id, values }` (values as update() takes them), all or none: each gets update()'s
   * own checks (its values and links, the record there and reached, whose it is kept, the table's rules against the
   * record as it was, the people it names, a unique value held once), and each change its own audit entry. A record is
   * changed once a call. Answers the records as they are now, in their order.
   */
  async function updateMany(ctx, tableIdOrKey, changes) {
    refuse(ctx);
    const shaped = (change) => change && typeof change === "object" && change.values && typeof change.values === "object" && !Array.isArray(change.values);
    if (!Array.isArray(changes) || !changes.every(shaped)) {
      throw new GateError(400, "updateMany takes a list of { id, values }.", { code: "apps_many_list" });
    }
    tooMany(changes.length);
    const { table, tables } = await guard.tableAs(ctx, tableIdOrKey, { forWrite: true });
    if (!changes.length) return [];
    const ids = changes.map((change) => String(change?.id ?? ""));
    if (new Set(ids).size < ids.length) {
      throw new GateError(400, "updateMany changes each record once a call.", { code: "apps_many_repeated" });
    }
    const inputs = changes.map((change) => cleanRecord(table, change.values));
    const rows = await within(ctx, null, async (txOptions) => {
      // Reads, rules and writes in this transaction, as a single change's are.
      const inTx = ctx.txOptions ? ctx : { ...ctx, txOptions };
      const api = await apiFor(inTx, tables, table);
      const known = await linkedOf(inTx, api, tables, table, inputs);
      const befores = await rowsById(api, table, ids);
      const rules = await beforeSaveEach(inTx, table, "update", cleanRecord);
      const checked = [];
      try {
        for (const [index, id] of ids.entries()) {
          await checkLinks(api, tables, table, inputs[index], known, inTx);
          const before = befores.get(id);
          if (!before || !(await guard.reaches(inTx, table, before))) {
            throw new GateError(404, "That record doesn't exist.", { code: "apps_record_not_found" });
          }
          let values = guard.keepOwner(table, inputs[index], before); // whose it is never changes (D-145)
          const ruled = await rules.apply(values, before);
          if (ruled !== values) await checkLinks(api, tables, table, (values = ruled), known, inTx);
          await checkPeople(inTx, table, values, before);
          checked.push({ id, before, values });
        }
      } finally {
        await rules.flush(); // the rules' runs are recorded together
      }
      await locks.check(inTx, tables, table, checked); // a linked record's layer fields change only through its layer (D-252)
      // A one-to-one link or unique value held by one record at most, once the changes are in (an obsolete record isn't
      // checked, as a single change doesn't check it).
      const live = checked.filter(({ before }) => !before[OBSOLETE]);
      const [taken] = await uniqueTakenIn(inTx, api, table, live.map(({ before, values }) => ({ ...before, ...values })), txOptions, {
        before: live.map(({ before }) => before)
      });
      if (taken) throw taken.error;
      const written = [];
      const isFile = (fieldId) => table.fields.some((field) => field.id === fieldId && isFileField(field));
      // Files the changes replaced or cleared, removed from Database files once they're in.
      const replaced = filesEnding(ctx, txOptions)?.cleared ?? [];
      for (const { id, before, values } of checked) {
        const changed = Object.entries(values).filter(([fieldId, value]) => !same(before[fieldId], value));
        if (!changed.length) continue;
        for (const [fieldId] of changed) if (before[fieldId]?.path && isFile(fieldId)) replaced.push(before[fieldId].path);
        const diff = Object.fromEntries(changed.map(([fieldId, value]) => [fieldId, [before[fieldId] ?? null, value]]));
        written.push({ id, before, values, diff });
      }
      if (written.length) {
        await api.resources[table.id].patchMany(
          { data: written.map(({ id, values }) => ({ id, ...values })), transaction: txOptions.trx },
          { includeObsolete: true }
        );
        await recordedAll(ctx, table, written.map(({ id, diff }) => ({ id, action: "update", changes: diff })), txOptions);
        await followed(ctx, api, tables, table, written.map(({ before, values }) => [before, { ...before, ...values }]), txOptions);
      }
      return checked.map(({ id, before, values }) => ({ ...before, ...values, id }));
    });
    return rows.map((row) => toRecord(table, row));
  }

  /** Puts away the records of `table` with `ids`, all or none (one the ctx doesn't reach is "not found"). */
  async function markObsoleteMany(ctx, tableIdOrKey, ids) {
    refuse(ctx);
    if (!Array.isArray(ids)) throw new GateError(400, "markObsoleteMany takes a list of record ids.", { code: "apps_many_list" });
    tooMany(ids.length);
    const { table, tables } = await guard.tableAs(ctx, tableIdOrKey, { forWrite: true });
    const wanted = [...new Set(ids.map(String))];
    if (!wanted.length) return [];
    const api = await apiFor(ctx, tables, table);
    const at = new Date().toISOString();
    return within(ctx, null, async (txOptions) => {
      const befores = await rowsById(api, table, wanted);
      // The table's rules on putting away, read once for them all, see each live record as it is (D-301).
      const rules = await beforeSaveEach(ctx.txOptions ? ctx : { ...ctx, txOptions }, table, "markObsolete", cleanRecord);
      const changes = [];
      try {
        for (const id of wanted) {
          const before = befores.get(id);
          if (!before || !(await guard.reaches(ctx, table, before))) {
            throw new GateError(404, "That record doesn't exist.", { code: "apps_record_not_found" });
          }
          if (!before[OBSOLETE]) await rules.apply({}, before);
          changes.push({ id, before, values: guard.keepOwner(table, { [OBSOLETE]: at }, before) });
        }
      } finally {
        await rules.flush(); // the rules' runs are recorded together
      }
      await locks.check(ctx, tables, table, changes.map(({ id, before }) => ({ id, before, values: null })));
      await api.resources[table.id].patchMany(
        { data: changes.map(({ id, values }) => ({ id, ...values })), transaction: txOptions.trx },
        { includeObsolete: true }
      );
      await recordedAll(ctx, table, changes.map(({ id }) => ({ id, action: "obsolete", changes: {} })), txOptions);
      await followed(ctx, api, tables, table, changes.map(({ before, values }) => [before, { ...before, ...values }]), txOptions);
      return changes.map(({ id }) => ({ id, obsolete: true }));
    });
  }

  return Object.freeze({
    createMany,
    updateMany,
    markObsoleteMany
  });
}
