import { isCalculated, isRollup } from "./calculated.js";
import { isObject } from "./definitions.js";
import { fieldsOf } from "./library.js";

// A list or cards in their own order (D-334): a records piece's `"order": "<number field>"` sorts its records by that
// field, and each row is moved by dragging its handle, or with Move up and Move down in its ⋮ menu for the keyboard.
// The piece's list or cards part keeps the field (`order`), its query sorted by it; a move (runtime.js `move`, with
// `to` `{ before: id }` or `{ after: id }`) renumbers the records the list shows (reorderChanges) and writes the
// changed ones through one updateMany, so the data gate's checks hold each as an edit of that field would.

/** The numbers a renumbering with gaps gives, one step apart, so a record can later go between two without them. */
export const ORDER_GAP = 10;
const NOT_SHOWN = "That record isn't in this list any more: it has been read again.";

/** Whether a field can keep records in order: a number people set, never one worked out. */
const orderable = (field) => field?.type === "number" && !isCalculated(field) && !isRollup(field);

/** The words naming the number fields a table can keep its records in order by. */
function orderWords(table) {
  const numbers = fieldsOf(table).filter(orderable).map((field) => field.key);
  return `is the number field the records are kept in order by, which each move renumbers: ${table.key} has ${numbers.length ? numbers.join(", ") : "none, so give it one first"}.`;
}

/** The save check of a records piece's `order`: a number field of its table people set, its own sort and headings. */
export function checkPieceOrder(at, node, table, refuse) {
  if (node.order === undefined) return;
  const named = typeof node.order === "string" ? fieldsOf(table).find((field) => field.key === node.order) : null;
  // An unknown field: the names check says which it may be.
  if (typeof node.order !== "string" || (named && !orderable(named))) refuse(`${at}.order`, orderWords(table));
  if (node.sort !== undefined) refuse(`${at}.sort`, `a list in its own order is sorted by ${node.order}: leave sort out.`);
  if (node.groupBy !== undefined) refuse(`${at}.groupBy`, "a list in its own order is one run of records, moved among each other: leave groupBy out.");
  if (isObject(node.rows)) refuse(`${at}.order`, "a script's rows can't be put in order: leave order out, or show the table's own records.");
}

/**
 * The save check of a list's or cards' `order` (the part a piece stands for, or one the Builder writes): a number field
 * of its rows' table that its query sorts by, with no headings.
 * @param {string} path
 * @param {object} node the part
 * @param {{ table: object | null, query: object | undefined, report: (path: string, message: string) => void }} parts
 *   its rows' table (null for a script's or totals' rows) and query
 */
export function checkPartOrder(path, node, { table, query, report }) {
  if (node.order === undefined) return;
  if (!table || query?.groupBy) return report(`${path}.order`, "a list in its own order shows a table's records (\"from\"), not a script's or a total's.");
  const named = fieldsOf(table).find((field) => field.key === node.order);
  if (!orderable(named)) return report(`${path}.order`, orderWords(table));
  if (query?.sort !== node.order) report(`${path}.order`, `a list in its own order shows its records by it: give its query "sort": "${node.order}".`);
  if (node.groupBy !== undefined) report(`${path}.groupBy`, "a list in its own order is one run of records, moved among each other: leave groupBy out.");
}

/**
 * The renumbering a move makes: `records` the list as shown, in order, each with its `id` and its number at `key`;
 * `rowId` moved before or after another (`to`, `{ before: id }` or `{ after: id }`). The records keep the numbers they
 * hold, in their new order, when those tell every one apart; else they are numbered again ORDER_GAP apart. Answers the
 * changed ones, `{ id, value }`, in their new order; throws with words for the person when the move names a record the
 * list doesn't show.
 * @param {Array<Record<string, unknown>>} records
 * @param {string} key
 * @param {string} rowId
 * @param {{ before?: string, after?: string }} to
 */
export function reorderChanges(records, key, rowId, to) {
  const beside = isObject(to) ? to.before ?? to.after : undefined;
  if (beside === undefined || beside === null) throw new Error("A record moves before or after another of the list.");
  const ids = records.map((record) => String(record.id));
  if (!ids.includes(String(rowId)) || !ids.includes(String(beside))) throw new Error(NOT_SHOWN);
  const rest = ids.filter((id) => id !== String(rowId));
  const at = rest.indexOf(String(beside)) + (to.before === undefined ? 1 : 0);
  const order = [...rest.slice(0, at), String(rowId), ...rest.slice(at)];
  const held = new Map(records.map((record) => [String(record.id), record[key]]));
  const numbers = [...held.values()];
  const apart = numbers.every((value) => typeof value === "number" && Number.isFinite(value)) && new Set(numbers).size === numbers.length;
  const values = apart ? numbers.toSorted((a, b) => a - b) : order.map((_, index) => (index + 1) * ORDER_GAP);
  return order.map((id, index) => ({ id, value: values[index] })).filter(({ id, value }) => held.get(id) !== value);
}
