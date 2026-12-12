import assert from "node:assert/strict";
import test from "node:test";
import { periodTotals } from "../../packages/apps/src/server/periodTotals.js";

// Totals by month of a date field (D-140, periodTotals.js): the database groups the records by day, read 200 days at a
// time, at most 4,000 days: records spanning exactly 4,000 days are all read and totalled; one day more is refused.
const DAY_MS = 86_400_000;
const days = (count) => Array.from({ length: count }, (_, index) => new Date(Date.UTC(2000, 0, 1) + index * DAY_MS).toISOString().slice(0, 10));

/** A table's records standing in for the database's groups by day, a page at a time in date order, with how many reads. */
function tableOf(spanned) {
  const reads = [];
  const api = {
    resources: {
      t_1: {
        aggregate: async ({ queryParams: { page } }) => {
          reads.push(page.number);
          return { data: spanned.slice((page.number - 1) * page.size, page.number * page.size).map((day) => ({ f_day: day, count: 1 })) };
        }
      }
    }
  };
  return { api, reads };
}
const byYear = (api) => periodTotals(api, { id: "t_1" }, null, { groupBy: "f_day", by: "year", measure: "count" });

test("records spanning exactly 4,000 days are all read and totalled by period", async () => {
  const { api, reads } = tableOf(days(4000));
  const totals = await byYear(api);
  assert.deepEqual(reads, Array.from({ length: 21 }, (_, index) => index + 1), "20 pages of 200 days, then an empty 21st");
  assert.equal(totals.reduce((sum, period) => sum + period.count, 0), 4000);
  assert.deepEqual([totals[0], totals.at(-1)], [{ key: "2000-01-01", count: 366 }, { key: "2010-01-01", count: 347 }]);
});

test("records spanning 4,001 days are refused, saying to filter them first", async () => {
  const { api, reads } = tableOf(days(4001));
  await assert.rejects(byYear(api), {
    statusCode: 400,
    code: "apps_period_too_long",
    message: "These records span more than 4000 different days: filter them first, such as to the last few years."
  });
  assert.deepEqual(reads, Array.from({ length: 21 }, (_, index) => index + 1), "the 21st page holds the day too many");
});
