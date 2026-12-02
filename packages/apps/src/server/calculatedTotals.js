import { PAGE_MAX } from "../shared/index.js";
import { periodStart } from "./periodTotals.js";
import { GateError } from "./validate.js";

/**
 * The data gate's sum or average of a calculated field (dataGate.js totals and grandTotal), from the gate's own parts.
 * @param {object} dependencies
 * @param {(table: object, row: object) => object} dependencies.toRecord a stored row as a record, its calculated fields worked out
 * @param {number} dependencies.max the most records a calculated field's sum or average is worked out from
 */
export function createCalculatedMeasure({ toRecord, max }) {
  /**
   * The sum or average (`measure`) of a calculated field, by `groupBy` (a stored field's id; a date's by `period`, its
   * week, month or year, as periodTotals groups it) or for all, as the database's aggregate answers them: groups with
   * the most first, a count of every record, and a total only over the records whose value could be worked out. The
   * records are read a page at a time, up to `max`; past that, they're counted and refused unread.
   */
  return async function calculatedMeasure(api, table, where, measure, fieldId, groupBy, period = null) {
    const field = table.fields.find((entry) => entry.id === fieldId);
    const counted = await api.resources[table.id].aggregate({ measures: { count: { count: "*" } } }, { where });
    if (Number(counted.data?.[0]?.count ?? 0) > max) {
      throw new GateError(400, `${field.label} is calculated, so its ${measure === "avg" ? "average" : "sum"} is worked out from the records, and there are more than ${max}: filter them first.`, {
        code: "apps_calculated_totals_too_many",
        params: { field: field.label, max }
      });
    }
    const groups = new Map();
    // No more pages than the bound fills, even when records are added while it reads.
    for (let number = 1; (number - 1) * PAGE_MAX < max; number += 1) {
      const { data } = await api.resources[table.id].query({ queryParams: { page: { size: PAGE_MAX, number } } }, { where });
      for (const row of data) {
        const key = groupBy ? (period ? periodStart(row[groupBy], period) : (row[groupBy] ?? null)) : null;
        const group = groups.get(key) || { key, count: 0, sum: 0, values: 0 };
        groups.set(key, group);
        group.count += 1;
        const value = toRecord(table, row)[fieldId];
        if (typeof value === "number") {
          group.sum += value;
          group.values += 1;
        }
      }
      if (data.length < PAGE_MAX) break;
    }
    return [...groups.values()]
      .map(({ key, count, sum, values }) => ({ key, count, ...(values ? { total: measure === "avg" ? sum / values : sum } : {}) }))
      .sort((first, second) => (second.total ?? -Infinity) - (first.total ?? -Infinity));
  };
}
