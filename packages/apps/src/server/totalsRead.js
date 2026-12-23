import { TOTALS_GROUPS, isCalculated, isLookup, isMultiple, largestFirst } from "../shared/index.js";
import { refuseDayRollups } from "./dayRollups.js";
import { refuseLookups } from "./lookupReads.js";
import { everyPeriod, newestPeriods } from "./periodTotals.js";
import { bothWhere } from "./sqlPlan.js";
import { GateError } from "./validate.js";
import { planFields } from "./visitorAccess.js";

/** The aggregate's measures for totals: how many records, and the sum or average of `field` as `total`. */
export const measuresOf = (measure, field) =>
  ({ count: { count: "*" }, ...(measure === "sum" || measure === "avg" ? { total: { [measure]: field } } : {}) });

/**
 * Totals' groups cut to TOTALS_GROUPS, the first (by a `period`, the newest), with `capped` when some were left out; or,
 * `paging` (a script's, never by a period), its `pages` pages of TOTALS_GROUPS from page `page` on, `capped` when more
 * follow.
 */
function upTo(groups, period, paging = null) {
  if (paging && !period) {
    const from = (paging.page - 1) * TOTALS_GROUPS;
    const kept = groups.slice(from, from + paging.pages * TOTALS_GROUPS);
    return { totals: kept, capped: groups.length > from + kept.length };
  }
  const kept = period ? newestPeriods(groups) : groups.slice(0, TOTALS_GROUPS);
  return { totals: kept, capped: groups.length > kept.length };
}

/** A row of the aggregate as a group: its key, its count, and its total when it has one. */
const groupOf = (groupBy) => (row) => ({
  key: row[groupBy],
  count: Number(row.count),
  ...(row.total !== undefined && row.total !== null ? { total: Number(row.total) } : {})
});

/**
 * The data gate's grouped totals (dataGate.js `totals` and `totalsListed`), from the gate's own parts.
 * @param {object} dependencies the gate's own
 * @param {{ tableAs: Function, mineWhere: Function, refuseHidden: Function }} dependencies.guard
 * @param {(ctx: object, table: object, where: object | null, fields: Array<string | null>) => object | null}
 *   dependencies.fencedWhere a visitor's reach added to a where
 * @param {(ctx: object, tables: object[], table: object) => Promise<object>} dependencies.apiFor
 * @param {Function} dependencies.calculatedMeasure a calculated field's sum or average (calculatedTotals.js)
 * @param {{ tagGroups: Function }} dependencies.anyapi a tags field's count of each tag (anyapi.js)
 */
export function createTotalsRead({ guard, fencedWhere, apiFor, calculatedMeasure, anyapi }) {
  /**
   * Grouped totals through json-rest-api's aggregate (2.2), so the same row policy applies as for
   * lists: the home's tenant, the page's filter, and obsolete records hidden. A visitor needs `list`,
   * and groups, sums and filters by readable fields only, over their rows. At most TOTALS_GROUPS groups, the largest
   * first (a period's newest, oldest first), as `totals`, and `capped` when there were more (D-164, amended 2026-12-12).
   * With `page` (1, 2, …; a script's records.totals), `pages` pages of TOTALS_GROUPS from that one, the largest first and
   * ties by the group as the aggregate breaks them, a grouped statement each, and `capped` when more groups follow.
   */
  return async function totalsListed(ctx, tableIdOrKey, { where = null, groupBy, by = null, measure = "count", field = null, page = null, pages = 1 } = {}) {
    const { table, tables } = await guard.tableAs(ctx, tableIdOrKey);
    await guard.refuseHidden(ctx, table, tables, [...planFields(where?.plan), groupBy, measure === "count" ? null : field]);
    refuseDayRollups(tables, table, [...planFields(where?.plan), groupBy, field]);
    // A lookup is filled in as records are read; a filter runs in the database, where it isn't (its grouping and total
    // are refused below, in their own words).
    refuseLookups(table, planFields(where?.plan));
    where = bothWhere(fencedWhere(ctx, table, where, [groupBy, measure === "count" ? null : field]), await guard.mineWhere(ctx, table));
    const api = await apiFor(ctx, tables, table);
    const grouping = table.fields.find((entry) => entry.id === groupBy);
    if (isCalculated(grouping)) {
      throw new GateError(400, `${grouping.label} is calculated, so records can't be grouped by it: group by a field it is worked out from.`, {
        code: "apps_calculated_group",
        params: { field: grouping.label }
      });
    }
    if (isMultiple(grouping)) {
      // A record holding several (D-334) would be in several groups at once.
      throw new GateError(400, `${grouping.label} holds several, so records can't be grouped by it: filter by one of them instead.`, {
        code: "apps_multiple_group",
        params: { field: grouping.label }
      });
    }
    const looked = [grouping, table.fields.find((entry) => entry.id === field)].find(isLookup);
    if (looked) {
      // A lookup (D-334) is filled in as records are read; totals run in the database, where it isn't.
      throw new GateError(400, `${looked.label} is looked up from a linked record, so records can't be grouped or totalled by it yet: use a field this table keeps.`, {
        code: "apps_lookup_unqueried",
        params: { field: looked.label }
      });
    }
    // A tags field's records are counted a tag a group (D-334, a records piece's chips), never a list of tags a group.
    if (grouping?.type === "tags" && measure === "count" && !page) return anyapi.tagGroups(api, table, where, { groupBy, max: TOTALS_GROUPS });
    const period = by && grouping?.type === "date" ? by : null;
    const paging = page ? { page, pages } : null;
    if (measure !== "count" && isCalculated(table.fields.find((entry) => entry.id === field))) {
      // Worked out in memory, in the aggregate's order (ties by the group), so its pages are the same every time.
      const groups = await calculatedMeasure(api, table, where, measure, field, groupBy, period);
      return upTo(period ? groups : groups.sort(largestFirst((group) => group.total)), period, paging);
    }
    if (period) return upTo(await everyPeriod(api, table, where, { groupBy, by, measure, field }), period);
    const sort = [measure === "count" ? "-count" : "-total"];
    if (paging) {
      // A page of TOTALS_GROUPS a statement, the aggregate breaking ties by the group, until none follow or `pages` are read.
      const totals = [];
      for (let number = page; number < page + pages; number += 1) {
        const { data = [], meta } = await api.resources[table.id].aggregate({
          groupBy: [groupBy],
          measures: measuresOf(measure, field),
          queryParams: { sort, page: { size: TOTALS_GROUPS, number } }
        }, { where });
        totals.push(...data.map(groupOf(groupBy)));
        if (!meta?.page?.hasMore) return { totals, capped: false };
      }
      return { totals, capped: true };
    }
    // One group past the most, to know there were more.
    const result = await api.resources[table.id].aggregate({
      groupBy: [groupBy],
      measures: measuresOf(measure, field),
      queryParams: { sort, page: { size: TOTALS_GROUPS + 1 } }
    }, { where });
    return upTo((result.data || []).map(groupOf(groupBy)), null);
  };
}
