import { isWorkedOut } from "./calculated.js";
import { isFileField, fieldAsShown, showValue } from "./formulas.js";
import { durationText } from "./durations.js";
import { isMultiple, valuesIn } from "./multiple.js";

// A table's records as a spreadsheet's cells and back (D-35), for the Data tab's CSV and Excel files and the bots' bulk
// actions: export writes a cell for each value, import matches a sheet's headers to fields and keys its rows by field id,
// and the data gate reads each cell as its field takes it (sheetInput.js).

/**
 * The most rows one import takes, and the most bytes the Data tab's request carrying them may be (the import route's
 * body limit): a file goes in whole, in one call and one transaction, so a row refused anywhere in it leaves nothing of
 * it (decision of 2026-12-12, D-183's amendment); a bigger file is refused in words, to be split.
 */
export const IMPORT_LIMITS = Object.freeze({ rows: 10000, bytes: 20 * 1024 * 1024 });

// What a cell holds for a value of the field: money in units, dates as real dates in Excel, a
// link as the linked record's title (the import looks titles up again), a file or picture as its name.
export function toCell(field, value, excel) {
  if (value === null || value === undefined || value === "") return null;
  field = fieldAsShown(field); // a lookup as the field it shows (D-334)
  // A person by name too (the import reads it back by name), tags as "a, b", a moment as a real date and time in Excel.
  // Several (D-334) comma-separated, as the import reads them back.
  if (isMultiple(field)) return valuesIn(field, value).map((each) => toCell({ ...field, options: { ...field.options, multiple: false } }, each, excel)).join(", ") || null;
  if (field.type === "link" || field.type === "person") return typeof value === "object" ? value.label : String(value);
  if (field.type === "tags") return Array.isArray(value) ? value.join(", ") : String(value);
  // Excel shows a moment's time too (its cells have no zone: UTC, as the import reads them back).
  if (field.type === "datetime") return excel ? { value: new Date(value), type: Date, format: "yyyy-mm-dd hh:mm" } : value;
  if (isFileField(field)) return value?.name ?? null;
  if (field.type === "money") return value / 100;
  // A duration as people say it ("1 h 30 m"), which the import reads back (D-334).
  if (field.type === "duration") return durationText(value);
  if (field.type === "date") return excel ? new Date(`${value}T00:00:00Z`) : value;
  if (field.type === "yesno") return excel ? Boolean(value) : value ? "Yes" : "No";
  // A colour by its name as shown ("Orange"), which the import reads back in any case.
  if (field.type === "colour") return showValue(field, value);
  return value;
}

// Which column fills which field. Headers match a field's label or key, ignoring case. A calculated field's or a
// roll-up's column (an exported sheet has them) is worked out again, never imported (D-78, D-140).
export function matchColumns(table, header) {
  const name = (value) => String(value ?? "").trim().toLowerCase();
  const named = (fields, cell) => fields.find((field) => name(field.label) === name(cell) || field.key === name(cell));
  const live = table.fields.filter((field) => !field.obsolete);
  // A file or picture goes onto a record by upload only (D-130): its column, a file's name, is ignored like any other.
  const fields = live.filter((field) => !isWorkedOut(field) && !isFileField(field));
  const columns = header.map((cell) => named(fields, cell) || null);
  const calculated = header.filter((cell, index) => !columns[index] && name(cell) && named(live.filter(isWorkedOut), cell));
  const ignored = header.filter((cell, index) => !columns[index] && name(cell) && !calculated.includes(cell));
  const missing = fields.filter((field) => field.options?.required && !columns.includes(field));
  return { columns, ignored, calculated, missing };
}

// An Excel date as the field takes it: a date and time as its instant, a date as its day, a time of day as its "HH:MM"
// (Excel keeps a time as a moment of its first day, with no zone: UTC, as the import reads it).
const cellText = (cell, field) => {
  if (!(cell instanceof Date)) return cell;
  if (field.type === "time") return cell.toISOString().slice(11, 16);
  return field.type === "datetime" ? cell.toISOString() : cell.toISOString().slice(0, 10);
};

/**
 * A sheet's rows (header left out) keyed by field id, as the data gate's import takes them: a column with no field, or
 * an empty cell, gives nothing.
 */
export const rowsFromSheet = (rows, columns) => rows.map((row) => Object.fromEntries(columns.flatMap((field, index) =>
  (field && row[index] !== null && row[index] !== undefined ? [[field.id, cellText(row[index], field)]] : []))));
