// A field that holds several (D-334): a person field's members (a meeting's attendees) or a link field's records (the
// contacts it is about), with `multiple: true` among its options, set as the field is made, since it is kept as a list
// (a JSON list of ids) rather than one value. Each value is checked as a single one is, and reads back as one does
// ({ id, label }); formulas see the list of ids, so `params.id in attendees` finds a record's. A field saved without
// the option, every one saved before it, holds one value as it always has. A file or picture field may hold several too
// (a job's photos, a claim's receipts): a list of its files, each added onto it, at most FILES_MAX.

/** The field types that may hold several. */
export const MULTIPLE_TYPES = Object.freeze(["person", "link", "file", "image"]);
/** The most values one field holds. */
export const MULTIPLE_MAX = 50;
/** The most files one file or picture field holds. */
export const FILES_MAX = 20;

/** Whether a field holds several values. */
export const isMultiple = (field) => field?.options?.multiple === true && MULTIPLE_TYPES.includes(field.type);

/**
 * A stored or read value of a field as the list of its single values: a several-holding field's list, a single field's
 * one value, and nothing for empty.
 */
export function valuesIn(field, value) {
  if (value === null || value === undefined || value === "") return [];
  if (isMultiple(field)) return Array.isArray(value) ? value : [value];
  return [value];
}

/** The file a part shows of a file or picture field: its one, or the first of several (D-334); null for none. */
export const firstFile = (field, value) => valuesIn(field, value)[0] ?? null;

/** The most values a field holding several keeps: FILES_MAX of files, MULTIPLE_MAX of anything else. */
export const multipleMax = (field) => (field?.type === "file" || field?.type === "image" ? FILES_MAX : MULTIPLE_MAX);

/**
 * A single value's id: a person's or a linked record's, as stored (an id) or read back ({ id, label }); a file's is its
 * place in Database files.
 */
export const idOfValue = (value) => String(value && typeof value === "object" ? (value.id ?? value.path) : value);
