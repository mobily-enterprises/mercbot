import { isDayRollup } from "./dayRollups.js";

// Lookup fields (D-334): a field of a table that shows a field of the record one of its links points to, "an invoice's
// client's email". It is never stored and nobody types it: whoever reads a record gets the linked record's value as it is
// then (the data gate fills it in with the link's own read, one query per linked table however many records), so no
// rule copies it and it never goes stale. It is stored by ids, `{ link, field }`, like a roll-up, so renames never touch
// it; a link or field it uses that is removed leaves it empty. It may show another lookup, reading on through the next
// link, at most LOOKUP_DEPTH links away and never back to itself. Filters, sorting and grouping run in the database,
// where it isn't, so they can't use one yet.

/** The most links a lookup reads through, a lookup of a lookup included. */
export const LOOKUP_DEPTH = 3;

/**
 * The types of field a lookup can show: what reads the same on any record. A link, a person or a file reads as its own
 * record's (a label, a member's name, a file kept by its record), so it isn't one.
 */
export const LOOKUP_SHOWS = Object.freeze(["text", "longtext", "email", "phone", "url", "choice", "tags", "number", "money", "date", "datetime", "yesno", "address", "colour", "lookup"]);

/** Whether a field is a lookup: it shows a field of the record its link points to. */
export const isLookup = (field) => field?.type === "lookup";

/**
 * One step of a lookup on `table`: its link (a live link field of `table`), the table that link points to, and the
 * field of that table it shows (live); null when any of them is gone.
 * @param {object[]} tables the home's tables
 * @param {object} table
 * @param {object} field the lookup
 */
export function lookupStep(tables, table, field) {
  const link = table?.fields.find((entry) => entry.id === field?.options?.link && !entry.obsolete && entry.type === "link");
  const target = link && tables.find((entry) => entry.id === link.options?.target && !entry.obsolete);
  const shown = target?.fields.find((entry) => entry.id === field.options?.field && !entry.obsolete);
  return shown ? { link, target, shown } : null;
}

/**
 * The steps a lookup reads through, to the stored field it shows at last: one for a lookup of a stored field, more for
 * a lookup of a lookup. Null when a step is gone, or past LOOKUP_DEPTH (never saved, lookupChainProblem).
 */
export function lookupChain(tables, table, field) {
  const steps = [];
  for (let current = { table, field }; isLookup(current.field);) {
    const step = steps.length < LOOKUP_DEPTH ? lookupStep(tables, current.table, current.field) : null;
    if (!step) return null;
    steps.push(step);
    current = { table: step.target, field: step.shown };
  }
  return steps;
}

/** The type a lookup's values show as: the stored field's it reads at last, or null when it reads nothing. */
export function lookupShows(tables, table, field) {
  const steps = lookupChain(tables, table, field);
  return steps?.length ? steps.at(-1).shown.type : null;
}

/** The tables a table's links point to, and those its lookups read on from (a lookup of a lookup's). */
export function linkedTables(tables, table) {
  const found = new Set(table.fields.filter((field) => field.type === "link").map((field) => tables.find((entry) => entry.id === field.options?.target)));
  found.delete(undefined);
  for (const field of table.fields.filter((entry) => !entry.obsolete && isLookup(entry))) {
    for (const step of (lookupChain(tables, table, field) || []).slice(1)) found.add(step.target);
  }
  // A day roll-up (D-334) reads the table it counts as records are read.
  for (const field of table.fields.filter((entry) => !entry.obsolete && isDayRollup(entry))) {
    const from = tables.find((entry) => entry.id === field.options.rollup.from);
    if (from) found.add(from);
  }
  return [...found];
}

/**
 * A lookup's settings by names, as the Builder writes them and people read them: its link and the field it shows, by
 * key, and the type it shows as (`shows`).
 */
export function lookupByNames(tables, table, field) {
  const step = lookupStep(tables, table, field);
  const keyOf = (fields, id) => fields?.find((entry) => entry.id === id)?.key ?? id;
  return {
    ...field.options,
    link: keyOf(table.fields, field.options?.link),
    field: keyOf(step?.target.fields, field.options?.field),
    shows: field.options?.shows ?? lookupShows(tables, table, field)
  };
}

/**
 * Why a lookup about to be saved, by ids, can't be, or null: `tables` hold it in its table already. One that comes back
 * to itself names the fields round, by key; one past LOOKUP_DEPTH says how far it may read.
 */
export function lookupChainProblem(tables, table, field) {
  const keys = [field.key];
  for (let current = { table, field }, depth = 0; isLookup(current.field); depth += 1) {
    const step = lookupStep(tables, current.table, current.field);
    if (!step) return null; // checked step by step before (registry.js checkLookup)
    keys.push(step.shown.key);
    if (step.shown.id === field.id) return `can't show itself: ${keys.join(" → ")}.`;
    if (depth + 1 >= LOOKUP_DEPTH && isLookup(step.shown)) return `reads through at most ${LOOKUP_DEPTH} links: ${keys.join(" → ")} goes further.`;
    current = { table: step.target, field: step.shown };
  }
  return null;
}
