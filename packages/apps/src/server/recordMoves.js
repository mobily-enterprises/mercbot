import { isBoard, movedValues } from "../shared/boards.js";
import { DATA_REFERENCE } from "../shared/definitions.js";
import { fieldsOf } from "../shared/library.js";
import { reorderChanges } from "../shared/pieceOrder.js";
import { GateError } from "./validate.js";

// Moving a screen's records by hand (runtime.js `move`): a card on a board, calendar or timeline (D-140, boards.js), and
// a record of a list or cards in their own order (D-334, shared/pieceOrder.js). Each changes its records through the
// data gate, as an edit of the fields moved would (their checks, the table's rules, a draft's practice copy).

/**
 * A list's or cards' record moved in their own order: the list as its query reads it (`read`, its first page), the
 * record `rowId` put before or after another (`to`), and the records whose number that changes written through one
 * updateMany. A list holding more than it reads at once can't be put in order, and a move to where the record is writes
 * nothing. Answers `{ moved }`, or `{ dryRun }` for a draft with nothing to preview on.
 * @param {import("./types.js").DataGate} gate
 * @param {object} actx the move's gate ctx
 * @param {{ table: object, node: object, read: () => Promise<{ records?: object[], total?: number | null }>,
 *   rowId: unknown, to: unknown, dryRun: boolean }} move
 */
async function orderMove(gate, actx, { table, node, read, rowId, to, dryRun }) {
  const field = fieldsOf(table).find((entry) => entry.key === node.order && entry.type === "number");
  if (!field) {
    throw new GateError(409, `${table.label} no longer has the number field this list is kept in order by: ask the Builder to give it another.`, { code: "apps_order_field_removed" });
  }
  const { records = [], total = null } = await read();
  // A read that doesn't say how many the list holds may have more past its first page: it isn't renumbered either.
  if (!Number.isInteger(total) || total > records.length) {
    throw new GateError(400, `This list holds more than ${records.length} records, too many to put in order by moving them: ask the Builder to narrow it down.`, {
      code: "apps_order_too_many",
      params: { max: records.length }
    });
  }
  let changes;
  try {
    changes = reorderChanges(records, field.key, String(rowId ?? ""), to);
  } catch (error) {
    throw new GateError(400, error.message, { code: "apps_move_invalid" });
  }
  if (dryRun) return { dryRun: true };
  if (changes.length) await gate.updateMany(actx, table.id, changes.map(({ id, value }) => ({ id, values: { [field.id]: value } })));
  return { moved: true };
}

/**
 * @param {object} dependencies the runtime's own
 * @param {import("./types.js").DataGate} dependencies.gate
 * @param {(ctx: object, slug: string, version: string, screenKey: string, given: object | null) => Promise<{ loaded: object, actx: object }>} dependencies.screenFor
 *   the screen a move runs on, and its gate ctx
 * @param {(screen: object, path: string) => any} dependencies.nodeAt the part a path points at
 * @param {(ctx: object, loaded: object, page: object, name: string, pageNumber: number) => Promise<object>} dependencies.runQuery
 *   a screen query's records, as the browser reads them
 * @param {(screen: object, state: unknown, params: unknown) => object} dependencies.pageValues the page values a query reads
 */
export function createRecordMoves({ gate, screenFor, nodeAt, runQuery, pageValues }) {
  /**
   * A card moved on a board, calendar or timeline (`path`: the part; boards.js): its record (`row`) takes the column's
   * choice, or its dates move by `to` days, through the data gate as an edit of those fields (its checks, the table's
   * rules, a visitor's access, a draft's practice copy). A view, and a part with `move: false`, only show. A list's or
   * cards' record in their own order (their `order`, a member's only) goes before or after another (`to`:
   * `{ before: id }` or `{ after: id }`), the list as `state` and `params` show it renumbered. Answers `{ dryRun }` when a
   * draft has nothing to preview on, as its buttons do.
   */
  async function move(ctx, { slug, version, screen: screenKey, path, row: rowId, to, state, params, loaded: given = null }) {
    const { loaded, actx } = await screenFor(ctx, slug, version, screenKey, given);
    if (loaded.app.kind === "view") throw new GateError(403, "A view only shows things.", { code: "apps_view_read_only" });
    const node = nodeAt(loaded.screen, path);
    const name = DATA_REFERENCE.exec(String(node?.rows))?.[1];
    const table = loaded.tableNamed(loaded.screen.data?.[name]?.from);
    if (["list", "cards"].includes(node?.type) && typeof node.order === "string" && !ctx.visitor) {
      if (!table) throw new GateError(409, "This list's table has been removed: ask the Builder to fix it.", { code: "apps_form_table_removed" });
      const page = pageValues(loaded.screen, state, params);
      return orderMove(gate, actx, { table, node, read: () => runQuery(actx, loaded, page, name, 1), rowId, to, dryRun: version === "draft" && !actx.practice });
    }
    if (!isBoard(node) || node.move === false) {
      throw new GateError(404, "That isn't a board, calendar or timeline whose cards move.", { code: "apps_move_not_found" });
    }
    // Named as boards.js names it ("this board"), never the Builder's word "part".
    if (!table) throw new GateError(409, `This ${node.type}'s table has been removed: ask the Builder to fix it.`, { code: "apps_form_table_removed" });
    const record = await gate.get(actx, table.id, String(rowId ?? ""));
    let values;
    try {
      values = movedValues(node, table, record, to);
    } catch (error) {
      throw new GateError(400, error.message, { code: "apps_move_invalid" });
    }
    if (!ctx.visitor && version === "draft" && !actx.practice) return { dryRun: true };
    await gate.update(actx, table.id, record.id, values);
    return { moved: true };
  }

  return Object.freeze({ move });
}
