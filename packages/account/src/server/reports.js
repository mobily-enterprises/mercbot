import { Readable } from "node:stream";
import { AccountError } from "./accountError.js";
import { DAILY_MONTHS, csvField, monthsBefore } from "./retention.js";
import { everyGroup, seen, unknownCallsOf, unknownMeasures } from "./spending.js";
import { totalsPage } from "./usageRepository.js";

// Spending reports (D-76): what a home spent over any range of days, by day, kind, bot and person, and the same as a
// CSV, read from the totals every finished piece of work adds to (D-73), never from each call's row, so a report costs
// the same for a busy home or a quiet one. Days are UTC's, as the totals keep them. The daily totals are kept 13
// months; a whole month is read from the monthly totals, kept for good, so an older month still has its totals
// (without its days). Everyone sees what was spent: owners and admins the whole home, a member their own use. What's
// spent is the totals' `spend` measure: what the work cost at its AI providers, unless a copy built on Mercbot names
// another.

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/u;
const DAY_MS = 86_400_000;
/** The longest range a report covers: a year and a day, so any calendar year fits. */
const MOST_DAYS = 366;
const CSV_COLUMNS = Object.freeze(["Bot", "Person", "Kind", "Uses", "Pictures", "Seconds", "Spent (USD)"]);
/** The column after what was spent when it is the providers' cost (D-272): the uses whose cost is unknown. */
const UNKNOWN_COLUMN = "Uses of unknown cost";
// The premium and the economy AI (D-72) are one "AI" line, priced by what each piece of work cost (Q32); work keeps its
// kind in the totals, as routing needs it. The images AI makes pictures and reads photos for the Vault, and the totals
// keep work by kind alone, so both are its one line, named for both.
const KIND_NAMES = Object.freeze({ premium: "AI", economy: "AI", images: "Pictures and photo reading", computer: "Computer time", computation: "Commands" });
const NANO_PER_DOLLAR = 1_000_000_000n;
/** What work nobody in the home asked for is spent by: a chat's computer, a bot tidying its memory. */
const BOTS_OWN_WORK = "Bots' own work";

/** A date "YYYY-MM-DD" as its parts, or null when it isn't a real one. */
function dateParts(text) {
  const match = DATE.exec(String(text || ""));
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const at = new Date(Date.UTC(year, month - 1, day));
  return at.getUTCMonth() === month - 1 && at.getUTCDate() === day ? { year, month, day } : null;
}

/** A day "YYYY-MM-DD", `days` after the given one. */
const dayAfter = ({ year, month, day }, days = 1) => new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);

/**
 * The range a report covers, from its first day to its last (both included), in UTC days. With no range, this month
 * so far. A range of one whole month is that month, read from the monthly totals; any other is read from the daily
 * totals, so it must start within the 13 months they're kept.
 * @param {{ from?: string, to?: string }} asked
 * @param {Date} now
 */
function reportRange(asked, now) {
  const today = now.toISOString().slice(0, 10);
  const from = dateParts(asked.from || `${today.slice(0, 8)}01`);
  const to = dateParts(asked.to || today);
  if (!from || !to) throw new AccountError(400, "Choose the days as YYYY-MM-DD.", { code: "report_range_invalid" });
  const days = Math.round((Date.UTC(to.year, to.month - 1, to.day) - Date.UTC(from.year, from.month - 1, from.day)) / DAY_MS) + 1;
  if (days < 1 || days > MOST_DAYS) {
    throw new AccountError(400, `A report covers 1 to ${MOST_DAYS} days, from its first day to its last.`, { code: "report_range_invalid" });
  }
  const first = dayAfter(from, 0);
  const before = dayAfter(to);
  const month = from.day === 1 && before.endsWith("-01") && to.year === from.year && to.month === from.month ? first : null;
  const daysKept = first >= `${monthsBefore(now, DAILY_MONTHS - 1)}-01`;
  if (!daysKept && !month) {
    throw new AccountError(400, `Day-by-day totals are kept ${DAILY_MONTHS} months: for an older month, choose the whole month.`, {
      code: "report_range_too_old"
    });
  }
  return { from: first, to: dayAfter(to, 0), before, days, month, daysKept };
}

/** Every day of a range, "YYYY-MM-DD", first to last. */
function everyDay(range) {
  const from = dateParts(range.from);
  return Array.from({ length: range.days }, (_, index) => dayAfter(from, index));
}

/**
 * One CSV field: quoted when it holds a comma, a quote or a line break, and a name a spreadsheet would read as a
 * formula (=, +, -, @ first) starts with an apostrophe, so opening the file runs nothing.
 */
export function csvCell(value) {
  return csvField(typeof value === "string" && /^[=+\-@\t\r]/u.test(value) ? `'${value}` : value);
}

/** Whole nanodollars as dollars with every digit kept, counted in integers, for a spreadsheet: "1.23", "0.000042". */
export function csvDollars(nano) {
  const amount = BigInt(String(nano ?? 0));
  const size = amount < 0n ? -amount : amount;
  const fraction = (size % NANO_PER_DOLLAR).toString().padStart(9, "0").replace(/0+$/u, "");
  return `${amount < 0n ? "-" : ""}${size / NANO_PER_DOLLAR}${fraction ? `.${fraction}` : ""}`;
}

/**
 * @param {object} dependencies
 * @param {{ usageDaily: any, usageMonthly: any }} dependencies.resources the totals' handles
 * @param {(reason: string) => object} dependencies.systemContext the feature's system scope
 * @param {import("@jskit-ai/users-core/server/types").UsersProfiles} dependencies.profiles
 * @param {string} [dependencies.spend] the totals' measure that is what was spent
 * @param {Record<string, string>} [dependencies.kindNames] what each kind of use is called, Mercbot's own unless a copy
 *   built on Mercbot names them its way: kinds given the same name are one line of a report
 * @param {() => Date} [dependencies.now]
 */
export function createReports({ resources, systemContext, profiles, spend = "costNano", kindNames = KIND_NAMES, now = () => new Date() }) {
  /** A row's count of calls of unknown cost (D-272) when what's spent is the providers' cost, else nothing. */
  const unknownOf = (row) => unknownCallsOf(spend, row);
  const { usageDaily, usageMonthly } = resources;

  /** A range's days, from the daily totals. */
  const daysOf = (homeId, reader, range) => ({
    handle: usageDaily,
    filters: { ...seen(homeId, reader), dayFrom: range.from, dayBefore: range.before }
  });
  /** A range's totals: its month's from the monthly totals, or its days'. */
  const totalsOf = (homeId, reader, range) => (range.month
    ? { handle: usageMonthly, filters: { ...seen(homeId, reader), month: range.month } }
    : daysOf(homeId, reader, range));

  /** People's names, by id: their display name, else their email's first part. */
  async function namesOf(userIds) {
    const ids = userIds.filter((id) => Number(id) > 0).map(String);
    if (!ids.length) return new Map();
    const found = await profiles.listByIds(ids, { context: systemContext("name the people in a home's spending report") });
    return new Map(found.map((user) => [String(user.id), user.displayName || String(user.email || "").split("@")[0] || "Someone"]));
  }

  /** A report's kinds, one line per name, each with the first of its kinds. */
  function kindLines(byKind) {
    const lines = new Map();
    for (const row of byKind) {
      const name = kindNames[row.kind] || row.kind;
      const line = lines.get(name) || { kind: row.kind, name, spentNano: 0, calls: 0, images: 0, seconds: 0, ...unknownOf({}) };
      for (const measure of ["spentNano", "calls", "images", "seconds", ...Object.keys(unknownOf({}))]) line[measure] += Number(row[measure]) || 0;
      lines.set(name, line);
    }
    return [...lines.values()];
  }

  /**
   * A home's spending over a range of days: the total, each day (while the daily totals are kept), each kind, each
   * bot and, for owners and admins, each person.
   * @param {string} homeId
   * @param {{ userId: string, manages: boolean, from?: string, to?: string }} reader
   */
  async function report(homeId, reader) {
    const range = reportRange(reader, now());
    const totals = totalsOf(homeId, reader, range);
    const options = { context: systemContext("add up the spending a home's member may see over a range of days") };
    // Each of a report's few groups (days, kinds, bots, people) from a range's totals.
    const groups = ({ handle, filters }, spec) => everyGroup(handle, { ...spec, filters }, options);
    const money = { spentNano: { sum: spend }, calls: { sum: "calls" }, ...unknownMeasures(spend) };
    const [byDay, byKind, byBot, byPerson] = await Promise.all([
      range.daysKept ? groups(daysOf(homeId, reader, range), { groupBy: ["day"], measures: { spentNano: { sum: spend }, ...unknownMeasures(spend) } }) : [],
      groups(totals, { groupBy: ["kind"], measures: { ...money, images: { sum: "images" }, seconds: { sum: "seconds" } } }),
      groups(totals, { groupBy: ["botId"], measures: { ...money, name: { max: "botName" } }, sort: ["-spentNano"] }),
      reader.manages ? groups(totals, { groupBy: ["userId"], measures: money, sort: ["-spentNano"] }) : []
    ]);
    const names = await namesOf(byPerson.map((row) => row.userId));
    const spentOn = new Map(byDay.map((row) => [String(row.day).slice(0, 10), row]));
    return {
      scope: reader.manages ? "home" : "own",
      from: range.from,
      to: range.to,
      daysKept: range.daysKept,
      totalNano: byKind.reduce((total, row) => total + (Number(row.spentNano) || 0), 0),
      // The calls whose cost is unknown (D-272), counted apart from the total, when what's spent is the providers' cost.
      ...unknownOf({ unknownCalls: byKind.reduce((total, row) => total + (Number(row.unknownCalls) || 0), 0) }),
      byDay: range.daysKept
        ? everyDay(range).map((day) => ({ day, spentNano: Number(spentOn.get(day)?.spentNano) || 0, ...unknownOf(spentOn.get(day)) }))
        : [],
      byKind: kindLines(byKind),
      byBot: byBot.map((row) => ({
        botId: Number(row.botId) > 0 ? String(row.botId) : null,
        name: row.name || "",
        spentNano: Number(row.spentNano) || 0,
        calls: Number(row.calls) || 0,
        ...unknownOf(row)
      })),
      byPerson: byPerson.map((row) => ({
        userId: Number(row.userId) > 0 ? String(row.userId) : null,
        name: names.get(String(row.userId)) || "",
        spentNano: Number(row.spentNano) || 0,
        calls: Number(row.calls) || 0,
        ...unknownOf(row)
      }))
    };
  }

  /**
   * A range's totals rows, a page at a time in their key's order (the day or month, bot, person and kind), each page the
   * rows after the last key read (usageRepository.js), so each costs the same however far in; each handed on as read.
   */
  async function* rowPages(handle, params, options) {
    const size = handle.pageLimits().request;
    for (let after = null; ;) {
      const rows = await totalsPage(handle, { ...params, after, size }, options);
      yield rows;
      if (rows.length < size) return;
      after = rows.at(-1);
    }
  }

  /**
   * Totals rows of one day (or month), bot and person, one per kind name: kinds with one name (the premium and the
   * economy AI's "AI") are added up into the first's place.
   */
  function byKindName(rows) {
    const lines = new Map();
    for (const row of rows) {
      const name = kindNames[row.kind] || row.kind;
      const line = lines.get(name);
      if (!line) {
        lines.set(name, { ...row, name, spent: BigInt(String(row[spend] ?? 0)) });
        continue;
      }
      for (const measure of ["calls", "images", "seconds", "unknownCostCalls"]) line[measure] = (Number(line[measure]) || 0) + (Number(row[measure]) || 0);
      line.spent += BigInt(String(row[spend] ?? 0));
    }
    return [...lines.values()];
  }

  /**
   * The same range as a CSV, streamed a page of totals at a time: one line per day, bot, person and kind name, or, for
   * a month older than the daily totals, per bot, person and kind name. A line adds up the totals rows of its keys
   * whose kinds share a name (the AI's two, Q32), however the pages fall. When what's spent is the providers' cost, a
   * line's uses of unknown cost (D-272) are the column after it, and a line whose cost is all unknown leaves what it
   * spent empty, never 0. The file name, and the stream of its lines.
   * @param {string} homeId
   * @param {{ userId: string, manages: boolean, from?: string, to?: string }} reader
   */
  function exportCsv(homeId, reader) {
    const range = reportRange(reader, now());
    const { handle, filters } = range.daysKept ? daysOf(homeId, reader, range) : totalsOf(homeId, reader, range);
    const period = range.daysKept ? "day" : "month";
    const unknown = spend === "costNano";
    const options = { context: systemContext("export the spending a home's member may see over a range of days") };
    const params = {
      filters,
      fields: [period, "botId", "botName", "userId", "kind", "calls", "images", "seconds", spend, ...(unknown ? ["unknownCostCalls"] : [])],
      period
    };
    const keyOf = (row) => `${String(row[period]).slice(0, 10)} ${row.botId} ${row.userId}`;
    /** Rows of whole keys as CSV lines: a line per kind name of each. */
    async function written(rows) {
      if (!rows.length) return "";
      const names = await namesOf([...new Set(rows.map((row) => row.userId))]);
      const groups = [];
      for (const row of rows) {
        if (groups.at(-1)?.key === keyOf(row)) groups.at(-1).rows.push(row);
        else groups.push({ key: keyOf(row), rows: [row] });
      }
      return groups.flatMap((group) => byKindName(group.rows)).map((row) => {
        const unknownCalls = Number(row.unknownCostCalls) || 0;
        return [
          String(row[period]).slice(0, range.daysKept ? 10 : 7),
          row.botName || (Number(row.botId) > 0 ? "A deleted bot" : "Not for a bot"),
          Number(row.userId) > 0 ? names.get(String(row.userId)) || "Someone who left" : BOTS_OWN_WORK,
          row.name,
          Number(row.calls) || 0,
          Number(row.images) || 0,
          Number(row.seconds) || 0,
          unknown && unknownCalls > 0 && row.spent === 0n ? "" : csvDollars(row.spent),
          ...(unknown ? [unknownCalls] : [])
        ].map(csvCell).join(",");
      }).join("\r\n") + "\r\n";
    }
    async function* lines() {
      yield `${[range.daysKept ? "Day" : "Month", ...CSV_COLUMNS, ...(unknown ? [UNKNOWN_COLUMN] : [])].map(csvCell).join(",")}\r\n`;
      // The rows sort by their keys, so the last key of a page may go on in the next: it's held until it's whole.
      let held = [];
      for await (const page of rowPages(handle, params, options)) {
        const rows = [...held, ...page];
        const lastKey = rows.length ? keyOf(rows.at(-1)) : null;
        held = rows.filter((row) => keyOf(row) === lastKey);
        yield await written(rows.filter((row) => keyOf(row) !== lastKey));
      }
      yield await written(held);
    }
    return { fileName: `mercbot-spending-${range.from}-to-${range.to}.csv`, stream: Readable.from(lines()) };
  }

  return Object.freeze({
    report,
    exportCsv
  });
}
