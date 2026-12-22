import { calculate, failedCheck, formulaValue, isCalculated } from "../shared/index.js";
import { GateError } from "./validate.js";

// The data gate's keeper of a table's checks across its fields (D-334, shared/tableChecks.js): every new record and
// every change, made by a form, an import, a bot, a button or a script, is refused in the table's own words when one of
// its checks is true of the record as it is saved. It runs after the table's rules on saving and the choice fields'
// moves, so the values they set are checked too.

/**
 * The table's rules on saving and its moves (choiceMoves.js) with its checks kept after them: `ruled` and `ruledEach`
 * take and answer what choiceMoves' do.
 * @param {{ ruled: Function, ruledEach: Function }} moved choiceMoves'
 */
export function createTableChecks({ ruled: moved, ruledEach: movedEach }) {
  const kept = (table, action, values, previous) => {
    if (action === "create" || action === "update") held(table, values, previous);
    return values;
  };

  /** The rules and moves, then the checks. */
  const ruled = async (ctx, table, action, values, previous, clean) =>
    kept(table, action, await moved(ctx, table, action, values, previous, clean), previous);

  /** The rules and moves for each save of many, each save's values then held to the checks. */
  async function ruledEach(ctx, table, action, clean) {
    const rules = await movedEach(ctx, table, action, clean);
    return {
      apply: async (values, previous) => kept(table, action, await rules.apply(values, previous), previous),
      flush: rules.flush
    };
  }

  return Object.freeze({
    ruled,
    ruledEach
  });
}

/**
 * Refuses (422 apps_table_check_failed, in the check's own words) a save whose record, `previous` (null for a new one)
 * with `values` over it, by field id, one of the table's checks is true of.
 */
function held(table, values, previous) {
  if (!table.options?.checks?.length) return;
  const saved = { ...previous, ...values };
  const record = { id: String(previous?.id ?? "") };
  for (const field of table.fields) if (!field.obsolete && !isCalculated(field)) record[field.key] = formulaValue(field, saved[field.id]);
  const failed = failedCheck(table, calculate(table, record, { asFormulas: true }));
  if (failed) throw new GateError(422, failed.message, { code: "apps_table_check_failed", params: { table: table.key } });
}
