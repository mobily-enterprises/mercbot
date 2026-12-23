import { isWorkedOut } from "./calculated.js";
import { isMultiple } from "./multiple.js";

// A table that refuses overlapping time ranges (D-334): its `noOverlap` option names its range's `start` and `end` fields
// (both dates, or both dates and times) and, optionally, the field whose value is the group a range is held within
// (`within`: one room, one booking at a time). Stored by field ids in the table's own options, so renames never touch
// it, and given and shown by field names. Ranges that only touch (one ends at 11:00, the next starts then) don't
// overlap. A table without it, as every table stored before it, takes any records. The data gate keeps it on every save
// (server/noOverlap.js).

/** The types a range's start and end may be: both the one or both the other. */
export const NO_OVERLAP_RANGE_TYPES = Object.freeze(["date", "datetime"]);
/** The types a range's group may be. */
export const NO_OVERLAP_GROUP_TYPES = Object.freeze(["link", "choice", "text", "person"]);

const typeWords = (field) =>
  field.type === "date" ? "a date" : field.type === "datetime" ? "a date and time" : `a ${field.type} field`;

/**
 * A table's no-overlap as given (`{ start, end, within? }`, each a live stored field's name or id), checked against the
 * table's fields, by field ids for storing: null for none (null or undefined given), or the `problem` in words.
 * @param {{ key: string, fields: object[] }} table the table as it will be
 * @param {unknown} given
 * @returns {{ noOverlap: { start: string, end: string, within?: string } | null, problem?: string }}
 */
export function cleanNoOverlap(table, given) {
  if (given === null || given === undefined) return { noOverlap: null };
  const fail = (problem) => ({ noOverlap: null, problem: `${table.key}: ${problem}` });
  if (typeof given !== "object" || Array.isArray(given)) return fail("no overlap is { start, end, within? }, by field names.");
  const unknown = Object.keys(given).filter((key) => !["start", "end", "within"].includes(key));
  if (unknown.length) return fail(`no overlap takes start, end and within, not ${unknown.join(", ")}.`);
  if (!given.start || !given.end) return fail("no overlap names its start and its end field.");
  const live = table.fields.filter((field) => !field.obsolete);
  const named = {};
  for (const part of ["start", "end", "within"]) {
    if (given[part] === undefined || given[part] === null || given[part] === "") continue;
    const name = String(given[part]);
    const field = live.find((entry) => entry.key === name) ?? live.find((entry) => entry.id === name);
    if (!field) return fail(`no overlap's ${part} is "${name}", and ${table.key} has no such field.`);
    if (isWorkedOut(field)) return fail(`no overlap's ${part} is a field people fill in, and ${field.key} is worked out by the app.`);
    named[part] = field;
  }
  const { start, end, within } = named;
  if (start.id === end.id) return fail("no overlap's start and end are two fields.");
  for (const field of [start, end]) {
    if (!NO_OVERLAP_RANGE_TYPES.includes(field.type) || (field === end && end.type !== start.type)) {
      return fail(`no overlap's start and end are both dates or both dates and times, and ${field.key} is ${typeWords(field)}.`);
    }
  }
  if (within && !NO_OVERLAP_GROUP_TYPES.includes(within.type)) {
    return fail(`no overlap's within is a link, choice, text or person field, and ${within.key} is ${typeWords(within)}.`);
  }
  // A group holding several is a list, which the gate compares whole, never by a shared member.
  if (within && isMultiple(within)) return fail(`no overlap's within is a field holding one value, and ${within.key} holds several.`);
  return { noOverlap: { start: start.id, end: end.id, ...(within ? { within: within.id } : {}) } };
}

/**
 * A table's no-overlap with its live fields themselves (`{ start, end, within }`, within null for none), or null: for a
 * table without one, or once one of its fields is removed.
 * @param {{ options?: object, fields: object[] }} table
 */
export function noOverlapOf(table) {
  const stored = table?.options?.noOverlap;
  if (!stored?.start || !stored?.end) return null;
  const live = (id) => table.fields.find((field) => field.id === id && !field.obsolete) ?? null;
  const [start, end, within] = [live(stored.start), live(stored.end), stored.within ? live(stored.within) : null];
  if (!start || !end || (stored.within && !within)) return null;
  return { start, end, within };
}

/** A table's no-overlap by field names, as it's given and shown: `{ start, end, within? }`, or null. */
export function noOverlapByNames(table) {
  const setting = noOverlapOf(table);
  if (!setting) return null;
  return { start: setting.start.key, end: setting.end.key, ...(setting.within ? { within: setting.within.key } : {}) };
}
