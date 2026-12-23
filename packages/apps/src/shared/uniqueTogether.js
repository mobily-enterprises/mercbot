import { isWorkedOut } from "./calculated.js";
import { CASELESS_TYPES } from "./fieldChecks.js";
import { isMultiple } from "./multiple.js";

// Fields unique together (D-334): a table's `unique` lists, each two or more of its fields that no two live records may
// hold the same values in at once, such as a habit and a day (one tick a habit a day), where each field alone repeats.
// They are stored in the table's options by field ids, so renames never touch them, and the data gate keeps them on
// every save (server/uniqueTogether.js). Compared as a unique field is: text, email and web address without case, the
// rest as stored; a record with any of the fields empty never counts, nor a put-away one, and on a personal table each
// person's are their own. A list naming a field removed since keeps nothing. A table stored before them has none.

/** The most lists a table holds, and the fields one names. */
export const UNIQUE_TOGETHER_MAX = 5;
export const UNIQUE_TOGETHER_FIELDS = { min: 2, max: 4 };
/** The kinds of field a list may name: one value each, compared as stored or without case. */
export const UNIQUE_TOGETHER_TYPES = new Set(["text", "email", "phone", "url", "choice", "link", "person", "number", "money", "date", "datetime"]);

/** Fields' labels as a person reads them together: "Habit and Day", "Room, Day and Hour". */
export function togetherWords(fields) {
  const labels = fields.map((field) => field.label || field.key);
  return labels.length > 1 ? `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}` : labels.join("");
}

/** Why one list (by field names) can't be a table's, or "", with its fields when it can. */
function listProblem(given, live) {
  const { min, max } = UNIQUE_TOGETHER_FIELDS;
  if (!Array.isArray(given) || !given.every((key) => typeof key === "string")) return { problem: "each list names fields, e.g. [\"habit\", \"day\"]." };
  if (given.length < min || given.length > max || new Set(given).size !== given.length) {
    return { problem: `each list names ${min} to ${max} different fields; one field alone is made unique on its own.` };
  }
  const fields = [];
  for (const key of given) {
    const field = live.find((entry) => entry.key === key);
    if (!field) return { problem: `it has no field "${key}".` };
    if (isWorkedOut(field) || !UNIQUE_TOGETHER_TYPES.has(field.type)) {
      return { problem: `${key} is a ${isWorkedOut(field) ? "worked-out" : field.type} field: only fields people fill with one value (text, email, phone, web address, choice, link, person, number, amount, date, date and time) can be unique together.` };
    }
    // A field holding several keeps a list, which the gate never compares member by member.
    if (isMultiple(field)) return { problem: `${key} holds several values: only fields holding one value can be unique together.` };
    fields.push(field);
  }
  return { fields };
}

/**
 * A table's lists as given by field names, checked against `fields` (the table's as they will be) and by field ids for
 * storing: `{ unique }`, null for none (null or an empty list), or `{ problem }` in words.
 * @param {unknown} given
 * @param {Array<{ id: string, key: string, type: string, obsolete?: boolean }>} fields
 */
export function uniqueTogetherByIds(given, fields) {
  if (given === undefined || given === null || (Array.isArray(given) && !given.length)) return { unique: null };
  if (!Array.isArray(given)) return { problem: "it is a list of lists of fields, e.g. [[\"habit\", \"day\"]]." };
  if (given.length > UNIQUE_TOGETHER_MAX) return { problem: `a table holds at most ${UNIQUE_TOGETHER_MAX} lists, and this gives ${given.length}.` };
  const live = fields.filter((field) => !field.obsolete && !field.obsoleteAt);
  const unique = [];
  for (const list of given) {
    const { fields: named, problem } = listProblem(list, live);
    if (problem) return { problem };
    unique.push(named.map((field) => field.id));
  }
  return { unique };
}

/** A table's stored lists by field ids, or none. */
const storedOf = (table) => (Array.isArray(table?.options?.unique) ? table.options.unique.filter(Array.isArray) : []);

/**
 * A table's lists by field names, as the Builder reads and writes them, or null for a table without (one stored before
 * them). A field removed since is left out by its id.
 * @param {{ fields: object[], options?: { unique?: string[][] } }} table
 */
export function uniqueTogetherByNames(table) {
  const stored = storedOf(table);
  if (!stored.length) return null;
  const keyOf = (id) => table.fields.find((field) => field.id === id)?.key ?? id;
  return stored.map((list) => list.map(keyOf));
}

/**
 * The lists a table keeps now, each `{ fields }` (its fields, in order): a list naming a field removed since keeps
 * nothing, so it is left out.
 * @param {{ fields: object[], options?: { unique?: string[][] } }} table
 */
export function uniqueTogetherOf(table) {
  const kept = [];
  for (const list of storedOf(table)) {
    const fields = list.map((id) => table.fields.find((field) => field.id === id && !field.obsolete));
    if (fields.every(Boolean)) kept.push({ fields });
  }
  return kept;
}

/**
 * One field's value in a list as it is compared, or null when it is empty (the record's values then never count): text,
 * email and web address without case, a date as its day and a time as its moment, the rest as stored.
 */
export function togetherPart(field, value) {
  if (value === null || value === undefined || value === "") return null;
  if (field.type === "date" || field.type === "datetime") {
    const time = value instanceof Date ? value : new Date(String(value));
    if (Number.isNaN(time.getTime())) return String(value);
    return field.type === "date" ? time.toISOString().slice(0, 10) : time.toISOString();
  }
  if (typeof value === "object") return value.id === undefined || value.id === null ? null : String(value.id); // a link or person read back
  return CASELESS_TYPES.has(field.type) ? String(value).toLowerCase() : String(value);
}
