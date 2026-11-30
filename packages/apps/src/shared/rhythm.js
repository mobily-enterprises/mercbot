import { isCalculated } from "./calculated.js";

// How often something runs out, in the apps' data queries (D-164). A grouped query's `every: { date, amount? }` works
// out, for each group, how fast what its records stand for is used up: people buy N units that last M days. With a
// group's dated records d1..dn (by day) and their amounts a1..an (each one when there's no amount field, or an empty
// amount), the last day's records aren't used up yet, so
//   perDay    = (a1 + … + a(n-1)) / (dn − d1)    units used a day (the amounts before the last day, over the days between)
//   usualDays = 1 / perDay                         the days one unit lasts
//   lastsDays = an / perDay                        the days the last day's amount lasts
//   dueOn     = dn + lastsDays, to the nearest day (half a day up), as YYYY-MM-DD
// with `last` = dn and `count` the group's dated records (each purchase, same-day ones too: "bought 5 times"), and
// usualDays and lastsDays from 0 to EVERY_DAYS_MAX (below). For the rate, records bought on the same day are one purchase:
// an is all the last day's amounts. With fewer than two different days (or nothing used before the last) the figures are null. The
// database works it out in one statement (anyapi.js everyGroups); everyOf here is the same for a script's tests.

/** The most groups an `every` answers: the soonest due first; past it the answer says it was cut (`capped`). */
export const EVERY_GROUPS = 100;
// One odd record never takes a list down: `usualDays` and `lastsDays` are at most 100 years (and `dueOn` with them), and
// an amount counts as at most a million billion either way, so the sums stay numbers; an amount that isn't a number
// (NaN, Infinity) counts as one, as an empty one does. anyapi.js everyGroups holds the same bounds.
export const EVERY_DAYS_MAX = 36500;
export const EVERY_AMOUNT_MAX = 1e15;
const DAY = 86400000;
const SETTINGS = ["date", "amount"];

/**
 * What's wrong with a query's `every` (its groupBy, and no by, sum or avg) on `table` (fields by key), as
 * [path under the query, message], or null.
 * @param {{ label: string, fields: object[] }} table
 * @param {{ every?: unknown, groupBy?: unknown, by?: unknown, sum?: unknown, avg?: unknown }} query
 * @returns {[string, string] | null}
 */
export function everyProblem(table, query) {
  const every = query.every;
  const named = (key) => table.fields.find((field) => !field.obsolete && field.key === key && !isCalculated(field));
  if (!every || typeof every !== "object" || Array.isArray(every)) return ["every", 'is { date: "<date field>", amount?: "<number field>" }.'];
  const extra = Object.keys(every).find((key) => !SETTINGS.includes(key));
  if (extra) return [`every.${extra}`, `"${extra}" isn't a setting of every: it has date and amount.`];
  if (!query.groupBy) return ["every", "needs groupBy: how often is worked out for each group."];
  const mixed = ["by", "sum", "avg"].find((key) => query[key] !== undefined);
  if (mixed) return ["every", `gives each group's count, last date, usual days and due date, so it doesn't go with ${mixed}.`];
  if (named(every.date)?.type !== "date") {
    const example = table.fields.find((field) => !field.obsolete && field.type === "date" && !isCalculated(field));
    return ["every.date", `must name a date field of ${table.label}${example ? `, e.g. "${example.key}"` : ""}.`];
  }
  if (every.amount !== undefined && !["number", "money"].includes(named(every.amount)?.type)) {
    return ["every.amount", `must name a number or money field of ${table.label} that isn't calculated.`];
  }
  return null;
}

/** A YYYY-MM-DD (or a date and time's day) as days since 1970, or null. */
const dayOf = (value) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/u.exec(String(value ?? ""));
  return match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / DAY : null;
};
const isoDay = (day) => new Date(day * DAY).toISOString().slice(0, 10);

/**
 * One group's figures from its first and last day, all its amounts and the last day's
 * (see above), in the order the database works them out, so both give the same numbers.
 */
export function rhythmFigures({ firstDay, lastDay, total, lastAmount }) {
  const usedBefore = total - lastAmount;
  if (!(lastDay > firstDay) || !(usedBefore > 0)) return { perDay: null, usualDays: null, lastsDays: null, dueOn: null };
  const perDay = usedBefore / (lastDay - firstDay);
  // The days `units` last, from none to the bound, never divided out past it.
  const lasting = (units) => (units <= 0 ? 0 : units >= EVERY_DAYS_MAX * perDay ? EVERY_DAYS_MAX : units / perDay);
  const lastsDays = lasting(lastAmount);
  return { perDay, usualDays: lasting(1), lastsDays, dueOn: isoDay(lastDay + Math.floor(lastsDays + 0.5)) };
}

/**
 * How often, worked out from records in memory (a script's tests' records, by field key): each group of `groupBy` as
 * { key, count, last, perDay, usualDays, lastsDays, dueOn }, the soonest due first, then by key; records without a
 * date are left out.
 * @param {object[]} records
 * @param {{ groupBy: string, date: string, amount?: string | null }} every
 */
export function everyOf(records, { groupBy, date, amount = null }) {
  const groups = new Map();
  for (const record of records) {
    const day = dayOf(record[date]);
    if (day === null) continue;
    const key = record[groupBy] ?? null;
    const given = amount ? record[amount] : null;
    const units = Number.isFinite(given) ? Math.min(Math.max(given, -EVERY_AMOUNT_MAX), EVERY_AMOUNT_MAX) : 1;
    const group = groups.get(key) || { key, count: 0, firstDay: day, lastDay: day, total: 0, lastAmount: 0 };
    groups.set(key, group);
    group.count += 1;
    group.total += units;
    group.firstDay = Math.min(group.firstDay, day);
    if (day > group.lastDay) Object.assign(group, { lastDay: day, lastAmount: 0 });
    if (day === group.lastDay) group.lastAmount += units;
  }
  return [...groups.values()]
    .map((group) => ({ key: group.key, count: group.count, last: isoDay(group.lastDay), ...rhythmFigures(group) }))
    .sort((first, second) => (first.dueOn ?? "￿").localeCompare(second.dueOn ?? "￿") || String(first.key ?? "").localeCompare(String(second.key ?? "")));
}
