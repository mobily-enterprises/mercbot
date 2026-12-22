import { isFileField } from "../shared/formulas.js";
import { FILES_MAX, isMultiple, valuesIn } from "../shared/multiple.js";
import { ALL_HELD, KEPT_FILE, fileFromUpload, filesTooMany } from "./validate.js";

// A record's files as a change leaves them (D-130, D-334). A file or picture field holding several keeps a list: a
// change names the files it keeps from the list the record holds (validate.js KEPT_FILE), each swapped here for the
// record's own, so a caller never names a place; one the record doesn't hold is refused. A file is added onto the list
// as every file held (ALL_HELD) and the new one, under the record's lock. Whatever leaves a record's file fields, and
// only that, goes from Database files once the change is in.

/** A list's value that keeps every file its record holds, and the `file` after them: a file added onto it. */
export const addedOnto = (file) => [Object.freeze({ [KEPT_FILE]: ALL_HELD }), file];

/** Whether `values` sets a file or picture field holding several: its change reads the record under its lock. */
export const setsFileList = (table, values) =>
  table.fields.some((field) => isMultiple(field) && isFileField(field) && values[field.id] !== undefined);

/**
 * `values` with each list of files as the change leaves it, from the record as it is (`before`, null for a new one):
 * each kept file the record's own, every held one where ALL_HELD stands, once each, at most FILES_MAX; null for none.
 * @param {object} table
 * @param {object} values cleaned values by field id (validate.js cleanRecord)
 * @param {object | null} before
 */
export function heldFiles(table, values, before) {
  let out = values;
  for (const field of table.fields) {
    if (!isMultiple(field) || !isFileField(field) || !Array.isArray(values[field.id])) continue;
    const held = valuesIn(field, before?.[field.id]).filter((file) => file?.path);
    const byPlace = new Map(held.map((file) => [file.path, file]));
    const files = new Map();
    for (const item of values[field.id]) {
      const kept = item?.[KEPT_FILE];
      if (kept === ALL_HELD) {
        for (const file of held) files.set(file.path, file);
      } else if (kept !== undefined) {
        if (!byPlace.has(kept)) throw fileFromUpload(field);
        files.set(kept, byPlace.get(kept));
      } else {
        files.set(item.path, item);
      }
    }
    if (files.size > FILES_MAX) throw filesTooMany(field);
    out = { ...out, [field.id]: files.size ? [...files.values()] : null };
  }
  return out;
}

/**
 * The files a change takes off its record: each its file fields held (`before`) that `values` no longer holds, a
 * replaced or cleared one's, or one a list keeps no more.
 */
export function filesLeaving(table, before, values) {
  const paths = [];
  for (const field of table.fields) {
    if (!isFileField(field) || values[field.id] === undefined) continue;
    const now = new Set(valuesIn(field, values[field.id]).map((file) => file?.path));
    for (const old of valuesIn(field, before?.[field.id])) if (old?.path && !now.has(old.path)) paths.push(old.path);
  }
  return paths;
}
