// The reads of the usage totals (D-73) that their table resources can't express.

/**
 * One page of a range's totals rows (the daily or the monthly totals' handle, `period` "day" or "month"), in their key's
 * order, the day or month, bot, person and kind, after the key `after` read last (null: from the start), with the day or
 * month as text, "YYYY-MM-DD": a date read as a JavaScript Date would be the server's own midnight.
 * @param {any} handle usageDaily or usageMonthly, or a copy's view of them
 * @param {{ filters: object, fields: string[], period: "day" | "month", after: Record<string, any> | null, size: number }} page
 * @param {object} options
 * @returns {Promise<Array<Record<string, any>>>}
 */
// Knex: report - a page by a row comparison on the totals' unique key (ux_usage_daily_key, ux_usage_monthly_key), which
// the index reads in order, so a page reads its own rows however far into a busy home's range it is; the handle's own
// cursor ORs a condition per key column, under which a page read every row after its day and sorted them
export async function totalsPage(handle, { filters, fields, period, after, size }, options) {
  const column = (field) => handle.column(field, "t");
  const key = [period, "botId", "userId", "kind"];
  const { query } = await handle.scopedQuery({ alias: "t", filters }, options);
  if (after) query.whereRaw("(??, ??, ??, ??) > (?::date, ?, ?, ?)", [...key.map(column), ...key.map((field) => after[field])]);
  const shown = (field) => (field === period ? handle.raw("to_char(??, 'YYYY-MM-DD')", [column(field)]) : column(field));
  return query.select(Object.fromEntries(fields.map((field) => [field, shown(field)]))).orderBy(key.map(column)).limit(size);
}
