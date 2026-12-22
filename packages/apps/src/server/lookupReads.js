import { LOOKUP_DEPTH, isLookup } from "../shared/lookups.js";
import { GateError } from "./validate.js";
import { isFenced } from "./visitorAccess.js";

// Lookup fields as records are read (D-334): the data gate fills each in from its link's own read (withLinks), so a
// lookup costs no read of its own, and a lookup of a lookup one read per table it reaches, however many records.

/** A table's live lookups through `link`, or those of them `only` names. */
export const lookupsThrough = (table, link, only = null) =>
  table.fields.filter((field) => !field.obsolete && isLookup(field) && field.options?.link === link.id && (!only || only.includes(field)));

/**
 * Refuses a read that filters or sorts by a lookup, `fieldIds` its fields: the lookup is filled in as records are read,
 * and filters and sorting run in the database, where it isn't.
 */
export function refuseLookups(table, fieldIds) {
  const lookup = table.fields.find((field) => isLookup(field) && fieldIds.includes(field.id));
  if (!lookup) return;
  const kept = table.fields.find((field) => field.id === lookup.options?.link)?.label ?? "the link";
  const why = `${lookup.label} is looked up from the record ${kept} links to as records are read`;
  throw new GateError(400, `${why}, so ${table.label} can't be filtered or sorted by it yet: filter or sort by a field ${table.label} keeps, such as ${kept}.`, {
    code: "apps_lookup_unqueried",
    params: { field: lookup.label, table: table.label }
  });
}

/**
 * @param {object} parts the data gate's own
 * @param {{ canRead: Function, reach: Function, hideRollups: Function }} parts.guard its table guard (tableGuard.js)
 * @param {(api: object, table: object, ids: string[], how?: { where?: object | null }) => Promise<Map<string, object>>}
 *   parts.rowsById a table's rows by id, a query per page of them
 * @param {(table: object, row: object) => object} parts.toRecord a stored row as a record
 */
export function createLookupReads({ guard, rowsById, toRecord }) {
  /**
   * Records' lookups through `link` filled in from the linked records' rows `found` (id → row, read with the link's own
   * read), each the value of the field it shows as the linked record has it now; a lookup of a lookup reads on through
   * the next link (fillLookups). Empty where the link is empty or gone, the linked record isn't one the ctx reaches, or
   * its table or field isn't theirs to read: a table they may not see (D-138), a field a visitor's access doesn't read, a
   * roll-up hidden from them. A record without the lookup's own value (a visitor's, projected to what they read) stays
   * without it.
   */
  async function lookUp(ctx, api, tables, { table, link, target, only = null, depth = 0 }, records, found) {
    const lookups = lookupsThrough(table, link, only);
    if (!lookups.length) return;
    const readable = !link.obsolete && target && !target.obsolete && (await guard.canRead(ctx, target));
    const access = isFenced(ctx) ? ctx.access?.tables?.get(target?.id) : null;
    const shownOf = (lookup) => {
      const shown = readable ? target.fields.find((field) => field.id === lookup.options?.field && !field.obsolete) : null;
      return shown && (!isFenced(ctx) || access?.read.has(shown.id)) ? shown : null;
    };
    const linked = new Map([...found].map(([id, row]) => [id, toRecord(target, row)]));
    if (readable && linked.size) {
      await guard.hideRollups(ctx, target, tables, [...linked.values()]);
      const deeper = lookups.map(shownOf).filter(isLookup);
      if (deeper.length && depth + 1 < LOOKUP_DEPTH) await fillLookups(ctx, api, tables, target, [...linked.values()], deeper, depth + 1);
    }
    for (const record of records) {
      for (const lookup of lookups.filter((entry) => Object.hasOwn(record, entry.id))) {
        const shown = shownOf(lookup);
        const row = shown && record[link.id] ? linked.get(String(record[link.id])) : null;
        record[lookup.id] = row ? (row[shown.id] ?? null) : null;
      }
    }
  }

  /** Records' lookups `only`, each link they read through read once for them all (lookUp). */
  async function fillLookups(ctx, api, tables, table, records, only, depth) {
    for (const link of table.fields.filter((field) => field.type === "link" && lookupsThrough(table, field, only).length)) {
      const target = tables.find((entry) => entry.id === link.options?.target);
      const ids = [...new Set(records.map((record) => record[link.id]).filter(Boolean))];
      const read = target && ids.length && (await guard.canRead(ctx, target));
      const found = read ? await rowsById(api, target, ids, { where: await guard.reach(ctx, target) }) : new Map();
      await lookUp(ctx, api, tables, { table, link, target, only, depth }, records, found);
    }
  }

  return Object.freeze({ lookUp });
}
