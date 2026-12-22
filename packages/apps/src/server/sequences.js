import { isSequence, sequenceValue } from "../shared/calculated.js";

// Sequence fields (D-334): each new record of a table gets the next number of each of its sequence fields, with the
// field's prefix ("INV-1001"). A field's counter is its row in app_sequences, the number its next record gets, locked in
// the create's own transaction and moved on by the records it makes: two creates at once, on one server or several (D-15),
// take their numbers one after the other, and a create that fails undoes its move with the rest of its work. Gaps are
// allowed, duplicates never. A draft's practice copy (D-71) counts in rows of its own, which start where the home's are,
// so it numbers on from the records it copied and never takes a number the home's next record needs.

// The row a counter keeps for the home's own records; a practice copy's is its copy's id.
const HOME = "";
const CONFLICT = Object.freeze({ keys: ["workspaceId", "copyId", "fieldId"], action: "ignore" });

/**
 * @param {object} dependencies
 * @param {import("@jskit-ai/resource-runtime/server/types").ResourceHandle} dependencies.appSequences the counters' handle
 */
export function createSequences({ appSequences }) {
  /** The counters of `fields` in `copyId`, locked in `txOptions`' transaction, in field order (one order on every path). */
  const lockedOf = (copyId, fields, txOptions) =>
    appSequences.lockWhere({ copyId, fieldIds: fields.map((field) => field.id) }, { ...txOptions, sort: ["fieldId"] });

  /**
   * The counters `fields` start from in `copyId`: a field's start (1 when it names none), or, in a practice copy, the
   * home's counter as it is (read, not locked: the copy only needs to start past the records it copied).
   */
  async function startsOf(copyId, fields, txOptions) {
    const fieldIds = fields.map((field) => field.id);
    const home = copyId === HOME ? [] : await appSequences.queryAll({ filters: { copyId: HOME, fieldIds } }, txOptions);
    const homeNext = new Map(home.map((row) => [row.fieldId, Number(row.next)]));
    return fields.map((field) => ({ copyId, fieldId: field.id, next: homeNext.get(field.id) ?? field.options?.start ?? 1 }));
  }

  /**
   * `rows` (new records' values by field id, in the order they are made) with each of `table`'s live sequence fields
   * numbered, in `txOptions`' transaction, the create's own: each field's counter locked (made first when the field has
   * none), the rows given its next numbers in their order, and the counter moved on past them. The same statements for one
   * row as for a hundred. `practice` is the ctx's practice copy, if any.
   * @param {{ fields: object[] }} table
   * @param {object[]} rows
   * @param {{ id: string } | null | undefined} practice
   * @param {{ context?: object, trx?: object }} txOptions
   */
  async function numbered(table, rows, practice, txOptions) {
    const fields = table.fields.filter((field) => !field.obsolete && isSequence(field));
    if (!fields.length || !rows.length) return rows;
    const copyId = practice?.id ?? HOME;
    let held = await lockedOf(copyId, fields, txOptions);
    if (held.length < fields.length) {
      // A field's first record: its counter is made, or found made by a create at once with this one, which this waits for.
      const have = new Set(held.map((row) => row.fieldId));
      const missing = fields.filter((field) => !have.has(field.id));
      await appSequences.createMany(await startsOf(copyId, missing, txOptions), { ...txOptions, onConflict: CONFLICT, returning: "none" });
      held = await lockedOf(copyId, fields, txOptions);
    }
    const nextOf = new Map(held.map((row) => [row.fieldId, Number(row.next)]));
    await appSequences.patchMany(held.map((row) => ({ id: row.id, next: Number(row.next) + rows.length })), { ...txOptions, returning: "none" });
    return rows.map((values, index) => ({
      ...values,
      ...Object.fromEntries(fields.map((field) => [field.id, sequenceValue(field, nextOf.get(field.id) + index)]))
    }));
  }

  /**
   * A practice copy's counters gone, in the caller's transaction, as its records go (emptied or dropped): the next record
   * made there starts again where the home's counters are then.
   */
  const clearCopy = (copyId, txOptions) => appSequences.deleteWhere({ copyId: String(copyId) }, { ...txOptions, returning: "none" });

  return Object.freeze({
    numbered,
    clearCopy
  });
}
