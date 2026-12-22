import { SELECTED_MOST } from "../shared/selectMany.js";
import { NeedsAttention } from "../shared/where.js";
import { bothWhere } from "./sqlPlan.js";
import { GateError } from "./validate.js";

// The rows picked on a list (D-334, shared/selectMany.js), as a selection's action runs on them (runtime.js): the ids the
// browser names are only ever names, read again here through the data gate as the person, in one read however many
// they are; an action through the list's own query, so an id the list doesn't show is refused, and its Undo through
// the table, since the action may have taken its rows out of the list (approved orders leave "Pending"). An update or
// markObsolete of "=rows" changes them all with the gate's many-record writes, all or none, in the steps' transaction.

// The most ids one `id in` takes (sqlPlan.js): more are asked for as several, in the same read.
const IDS_A_LIST = 100;
const OUTSIDE = "Some of the rows picked aren't in this list any more: pick them again.";

/** Whether a path's parts end at a list's selection's action or its Undo ("select/actions/0/do", ".../undo"). */
export const isSelectPlace = (parts) => parts.at(-4) === "select" && parts.at(-3) === "actions" && ["do", "undo"].includes(parts.at(-1));

/**
 * The ids a press names (`rows`), each once, in their order; a tryout's press names one row (`row`) instead, the row it
 * picks. Refused in words when none is picked or more than SELECTED_MOST are.
 */
export function pickedIds(rows, row) {
  const given = Array.isArray(rows) ? rows : row === null || row === undefined ? [] : [row];
  const ids = [...new Set(given.filter((id) => ["string", "number"].includes(typeof id)).map(String))];
  if (!ids.length) throw new GateError(400, "Pick at least one row first.", { code: "apps_select_none" });
  if (ids.length > SELECTED_MOST) {
    throw new GateError(400, `Pick at most ${SELECTED_MOST} rows at a time.`, { code: "apps_select_too_many", params: { max: SELECTED_MOST } });
  }
  return ids;
}

/** The records with these ids, as a where: an `id in` for each hundred of them. */
function idsWhere(ids) {
  const items = [];
  const values = {};
  for (let at = 0; at < ids.length; at += IDS_A_LIST) {
    const name = `ids${at / IDS_A_LIST}`;
    values[name] = ids.slice(at, at + IDS_A_LIST);
    items.push({ kind: "in", field: { name: "id" }, value: `picked.${name}` });
  }
  return { plan: items.length === 1 ? items[0] : { kind: "or", items }, variables: { picked: "dyn" }, values: { picked: values } };
}

/**
 * The records picked, read again as the person (`actx`), in the order picked: through the list's query (`whereOf`, its
 * where with the page's values) for an action, `against` it, else through the table alone. Every id must be one of
 * them, or nothing runs.
 * @param {import("./types.js").DataGate} gate
 * @param {object} actx the action's gate ctx
 * @param {{ table: object | null, whereOf: (table: object) => object | null, ids: string[], against: boolean }} picked
 * @returns {Promise<{ table: object, records: object[] }>}
 */
export async function readPicked(gate, actx, { table, whereOf, ids, against }) {
  if (!table) throw new GateError(409, "This list's table has been removed: ask the Builder to fix the list.", { code: "apps_form_table_removed" });
  let where = null;
  try {
    where = against ? whereOf(table) : null;
  } catch (error) {
    if (!(error instanceof NeedsAttention)) throw error;
    throw new GateError(409, "This list needs attention: it uses a field that has been removed. Ask the Builder to tidy it.", { code: "apps_select_attention" });
  }
  const { records } = await gate.read(actx, table.id, { where: bothWhere(where, idsWhere(ids)), page: { size: SELECTED_MOST, number: 1 } });
  if (records.length !== ids.length) throw new GateError(404, OUTSIDE, { code: "apps_select_outside" });
  const byId = new Map(records.map((record) => [String(record.id), record]));
  return { table, records: ids.map((id) => byId.get(id)) };
}

/**
 * An update or markObsolete step of "=rows": every record picked changed at once (the gate's updateMany, its set worked
 * out on each one's formula record, `set(row)`), or put away (markObsoleteMany, each then `removed` for the snackbar's
 * Undo, D-232), in the steps' transaction; a dry run only notes the writes.
 * @param {import("./types.js").DataGate} gate
 * @param {object} actx the action's gate ctx
 * @param {"update" | "markObsolete"} kind
 * @param {{ table: object, records: object[], rows: object[] }} picked the records and their formula records
 * @param {{ set: (row: object) => object, txOptions: object | null, dryRun: boolean, writes: object[], removed: object[] | null }} run
 */
export async function changePicked(gate, actx, kind, picked, { set, txOptions, dryRun, writes, removed }) {
  const { table, records, rows } = picked;
  const ctx = txOptions ? { ...actx, txOptions } : actx;
  if (kind === "update") {
    const changes = records.map((record, index) => ({ id: String(record.id), values: set(rows[index]) }));
    writes.push(...changes.map(({ id, values }) => ({ update: table.key, id, values })));
    if (!dryRun) await gate.updateMany(ctx, table.id, changes, { most: SELECTED_MOST });
    return;
  }
  const ids = records.map((record) => String(record.id));
  writes.push(...ids.map((id) => ({ markObsolete: table.key, id })));
  if (dryRun) return;
  await gate.markObsoleteMany(ctx, table.id, ids, { most: SELECTED_MOST });
  removed?.push(...ids.map((id) => ({ table: table.key, id })));
}
