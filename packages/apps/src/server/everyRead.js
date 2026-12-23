import { isCalculated } from "../shared/calculated.js";
import { EVERY_GROUPS } from "../shared/rhythm.js";
import { refuseDayRollups } from "./dayRollups.js";
import { refuseLookups } from "./lookupReads.js";
import { bothWhere } from "./sqlPlan.js";
import { GateError } from "./validate.js";

/**
 * The data gate's `every` (D-164, shared/rhythm.js): how often each group runs out. `groupBy`, `date` and `amount` are
 * field ids, a stored field, a stored date field and a stored number or money field. Held as a list is: a visitor to
 * their access and readable fields, a person to a private table they may read (D-138) and to their own records of a
 * personal one (D-145), in the home's records or a draft's practice copy, in a script run's transaction when there is
 * one (apiFor's). One statement (anyapi.js everyGroups); at most EVERY_GROUPS groups, the soonest due first, as { groups, capped }.
 * @param {object} dependencies the gate's own
 * @param {{ tableAs: Function, mineWhere: Function, refuseHidden: Function }} dependencies.guard
 * @param {(ctx: object, table: object, where: object | null, fields: Array<string | null>) => object | null}
 *   dependencies.fencedWhere a visitor's reach added to a where
 * @param {(ctx: object, tables: object[], table: object) => Promise<object>} dependencies.apiFor
 * @param {import("./types.js").Anyapi} dependencies.anyapi
 * @param {(plan: object | null) => string[]} dependencies.planFields the field ids a where's plan compares
 */
export function createEveryRead({ guard, fencedWhere, apiFor, anyapi, planFields }) {
  return async function every(ctx, tableIdOrKey, { where = null, groupBy, date, amount = null }) {
    const { table, tables } = await guard.tableAs(ctx, tableIdOrKey);
    const asked = [...planFields(where?.plan), groupBy, date, amount];
    // Nothing it can't see answers by its values (D-138): a roll-up over a private table, or what's worked out from one.
    await guard.refuseHidden(ctx, table, tables, asked);
    // A lookup or a day roll-up is worked out as records are read, and this runs in the database, where neither is.
    refuseLookups(table, asked);
    refuseDayRollups(tables, table, asked);
    const stored = (id, types = null) =>
      table.fields.some((field) => field.id === id && !field.obsolete && !isCalculated(field) && (!types || types.includes(field.type)));
    if (!stored(groupBy) || !stored(date, ["date"]) || (amount && !stored(amount, ["number", "money"]))) {
      throw new GateError(400, `How often is worked out by a stored field of ${table.label}, over a date field and a number field.`, {
        code: "apps_every_fields",
        params: { table: table.label }
      });
    }
    const reached = bothWhere(fencedWhere(ctx, table, where, [groupBy, date, amount]), await guard.mineWhere(ctx, table));
    const api = await apiFor(ctx, tables, table);
    return anyapi.everyGroups(api, table, reached, { groupBy, date, amount, max: EVERY_GROUPS });
  };
}
