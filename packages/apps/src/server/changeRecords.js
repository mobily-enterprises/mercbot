import { fromSheet } from "./sheetInput.js";
import { GateError } from "./validate.js";
import { refuse } from "./visitorAccess.js";

const ROWS_MAX = 500;

/**
 * The data gate's changeRecords (dataGate.js), from the gate's own parts.
 * @param {object} dependencies the gate's own
 * @param {{ tableAs: Function }} dependencies.guard
 * @param {import("./types.js").Anyapi} dependencies.anyapi
 * @param {(ctx: object) => string} dependencies.homeOf the home a ctx acts in
 * @param {(ctx: object, api: object, tables: object[], table: object, rows: object[]) => Promise<{ titles: Map<string, string[]> }>}
 *   dependencies.linkTitles the rows' link titles, read once
 * @param {(ctx: object) => Promise<Map<string, string[]>>} dependencies.membersByName
 * @param {(ctx: object, work: (txOptions: object) => Promise<void>) => Promise<void>} dependencies.withTransaction
 * @param {(ctx: object, table: string, id: string, input: object, options: object) => Promise<object>} dependencies.update
 * @param {(ctx: object, table: string, id: string, options: object) => Promise<object>} dependencies.markObsolete
 */
export function createChangeRecords({ guard, anyapi, homeOf, linkTitles, membersByName, withTransaction, update, markObsolete }) {
  /**
   * Changes a spreadsheet's records in one transaction (the bots' bulk changes): each row is `{ id, values, obsolete }`,
   * its values keyed by field id as an import's are, and only the cells it holds change (an empty one leaves its field
   * as it is); `obsolete` marks the record obsolete instead. Every row gets update()'s or markObsolete()'s own checks; if
   * any fails (or `dryRun`), the transaction is rolled back and nothing is written, so a dry run checks everything a
   * write would. Errors name the sheet row (`firstRow` is the first one's number). Each change has its own audit entry.
   */
  return async function changeRecords(ctx, tableIdOrKey, rows, { dryRun = false, firstRow = 2 } = {}) {
    refuse(ctx);
    const { table, tables } = await guard.tableAs(ctx, tableIdOrKey, { forWrite: true });
    if (!Array.isArray(rows) || !rows.length) throw new GateError(400, "There are no rows to change.", { code: "apps_import_empty" });
    if (rows.length > ROWS_MAX) {
      throw new GateError(400, `At most ${ROWS_MAX} rows at a time.`, { code: "apps_import_too_many", params: { max: ROWS_MAX } });
    }
    const api = await anyapi.instanceFor(homeOf(ctx), tables);
    // The rows' link titles and people, read once for them all.
    const changing = rows.filter((row) => !row.obsolete).map((row) => row.values || {});
    const { titles } = changing.length ? await linkTitles(ctx, api, tables, table, changing) : { titles: new Map() };
    const members = table.fields.some((field) => field.type === "person") ? await membersByName(ctx) : new Map();
    const errors = [];
    const done = { changed: 0, obsolete: 0 };
    const rolledBack = new Error("rolled back");
    try {
      await withTransaction(ctx, async (txOptions) => {
        for (const [index, row] of rows.entries()) {
          try {
            if (row.obsolete) {
              await markObsolete(ctx, table.id, row.id, { txOptions });
              done.obsolete += 1;
            } else {
              const input = fromSheet(table, row.values, titles, members);
              if (!Object.keys(input).length) continue; // nothing to change on this line
              await update(ctx, table.id, row.id, input, { txOptions });
              done.changed += 1;
            }
          } catch (error) {
            if (!(error instanceof GateError)) throw error;
            errors.push({ row: firstRow + index, message: error.message });
            if (errors.length >= 20) break;
          }
        }
        if (dryRun || errors.length) throw rolledBack;
      });
    } catch (error) {
      if (error !== rolledBack) throw error;
      return { changed: 0, obsolete: 0, checked: errors.length ? 0 : done.changed + done.obsolete, errors };
    }
    return { ...done, errors: [] };
  };
}
