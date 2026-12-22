import { PAGE_MAX, dayBefore, homeToday, isDayRollup } from "../shared/index.js";
import { rollupWhere } from "./rollups.js";
import { bothWhere } from "./sqlPlan.js";
import { GateError } from "./validate.js";
import { isFenced } from "./visitorAccess.js";

// Day roll-ups as records are read (D-334, shared/dayRollups.js): a streak and today depend on the day, so the data gate
// works them out for the records it reads, never stores them. Those reading the same linked table, link, date and filter
// share one grouped read of its records a page (anyapi.js dayRuns), over the records the reader reaches there (a personal
// table's, their own), so a page costs the same however many records it shows and however long their histories.

/** A table's live day roll-ups, grouped by what they read: one read a group. */
function dayGroups(table) {
  const groups = new Map();
  for (const field of table.fields.filter((entry) => !entry.obsolete && isDayRollup(entry))) {
    const { from, link, field: date, where = "" } = field.options.rollup;
    const key = `${from}\n${link}\n${date}\n${where}`;
    if (!groups.has(key)) groups.set(key, { from, link, date, where, fields: [] });
    groups.get(key).fields.push(field);
  }
  return [...groups.values()];
}

/**
 * Refuses a read that filters, sorts, groups or totals by a day roll-up, `fieldIds` its fields: it is worked out as
 * records are read, and those run in the database, where it isn't.
 */
export function refuseDayRollups(tables, table, fieldIds) {
  const daily = table.fields.find((field) => isDayRollup(field) && fieldIds.includes(field.id));
  if (!daily) return;
  const from = tables.find((entry) => entry.id === daily.options.rollup.from)?.label ?? "the linked table";
  const why = `${daily.label} is worked out from ${from} for today as records are read`;
  throw new GateError(400, `${why}, so ${table.label} can't be filtered, sorted or totalled by it: show it, or filter ${from} by their date.`, {
    code: "apps_day_rollup_unqueried",
    params: { field: daily.label, table: table.label }
  });
}

/**
 * @param {object} parts the data gate's own
 * @param {{ canRead: Function, reach: Function }} parts.guard its table guard (tableGuard.js)
 * @param {{ dayRuns: Function }} parts.anyapi the record store's days in a row (anyapi.js)
 */
export function createDayRollups({ guard, anyapi }) {
  /**
   * Records' day roll-ups worked out for today (the home's, or an app test's fixed day): a streak is the days in a row
   * ending today, or yesterday while today has none, else 0; today is whether a linked record falls today. Each over the
   * linked records the ctx reaches that its filter keeps; empty where the linked table isn't theirs to read, or a
   * visitor's access doesn't read its date. A record without the roll-up's own value (a visitor's, projected to what they
   * read) stays without it.
   */
  async function fillDayRollups(ctx, api, tables, table, records) {
    const groups = records.length ? dayGroups(table) : [];
    if (!groups.length) return;
    const today = homeToday();
    const yesterday = dayBefore(today);
    for (const group of groups) {
      const wanting = records.filter((record) => group.fields.some((field) => Object.hasOwn(record, field.id)));
      if (!wanting.length) continue;
      const child = tables.find((entry) => entry.id === group.from);
      const access = isFenced(ctx) ? ctx.access?.tables?.get(group.from) : null;
      const readable = child && !child.obsolete && (await guard.canRead(ctx, child)) && (!isFenced(ctx) || access?.read.has(group.date));
      const runs = new Map();
      if (readable) {
        const where = bothWhere(group.where ? rollupWhere(child, group.where) : null, await guard.reach(ctx, child));
        const ids = [...new Set(wanting.map((record) => record.id))];
        for (let start = 0; start < ids.length; start += PAGE_MAX) {
          const asked = { link: group.link, date: group.date, ids: ids.slice(start, start + PAGE_MAX), today };
          for (const [id, run] of await anyapi.dayRuns(api, child, where, asked)) runs.set(id, run);
        }
      }
      for (const record of wanting) {
        const run = runs.get(record.id);
        for (const field of group.fields.filter((entry) => Object.hasOwn(record, entry.id))) {
          if (!readable) record[field.id] = null;
          else if (field.options.rollup.measure === "today") record[field.id] = run?.last === today;
          else record[field.id] = run && run.last >= yesterday ? run.streak : 0;
        }
      }
    }
  }

  return Object.freeze({ fillDayRollups });
}
