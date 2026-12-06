// Days as calendars and timelines count them (D-140), YYYY-MM-DD, and the days each shows: what its screen's runtime
// reads for it (appRuntime.js showDays), so a part reads the records it places, not its query's first page.

/** Whole days from one day (YYYY-MM-DD) to another. */
export const daysApart = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** A day moved by whole days (YYYY-MM-DD). */
export const addDay = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Monday of a day's week (YYYY-MM-DD). */
export const mondayOf = (day) => addDay(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));

/** The days a timeline shows: four weeks from a Monday. */
export const TIMELINE_DAYS = 28;

/** A calendar's month (`cursor`, any day of it) as it draws it: the weeks from the Monday before its first day, whole. */
export function monthDays(cursor) {
  const first = `${cursor.slice(0, 7)}-01`;
  const start = mondayOf(first);
  const weeks = Math.ceil((daysApart(start, first) + new Date(Date.UTC(Number(first.slice(0, 4)), Number(first.slice(5, 7)), 0)).getUTCDate()) / 7);
  return Array.from({ length: weeks * 7 }, (_, index) => addDay(start, index));
}

/**
 * The days a calendar or timeline `node` shows when it opens on `today`, and the fields it places its records by: a
 * calendar's month (its week, on a narrow screen, is in it) and the day after it, a timeline's four weeks from this Monday.
 */
export function openingDays(node, today) {
  if (node.type === "timeline") {
    const from = mondayOf(today);
    return { fields: { start: node.start, ...(node.end ? { end: node.end } : {}) }, from, to: addDay(from, TIMELINE_DAYS - 1) };
  }
  // A calendar reads the day after its last too: an all-day event of its last day sits there east of UTC+12 (AppCalendar).
  const days = monthDays(today);
  return { fields: { date: node.date }, from: days[0], to: addDay(days.at(-1), 1) };
}
