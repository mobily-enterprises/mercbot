// A template's sample is written for a day, its `sampleDay` ("YYYY-MM-DD"): installed on a later day, every date and date
// and time in it moves on by the whole days between, so a sample installed weeks after it was written isn't stale, and
// what it shows coming up hasn't come due at once (the person, 3 Dec 2026). A sample with dates names its day.
const DATED = new Set(["date", "datetime"]);
const DAY = /^(\d{4})-(\d{2})-(\d{2})/u;
const DAY_MS = 86400000;

/** The moment a "YYYY-MM-DD" (or a value starting with one) starts in UTC, or null when it doesn't start with a real day. */
function dayAt(value) {
  const [, year, month, date] = DAY.exec(String(value)) || [];
  if (!year) return null;
  const at = Date.UTC(Number(year), Number(month) - 1, Number(date));
  return new Date(at).toISOString().slice(0, 10) === String(value).slice(0, 10) ? at : null;
}

/** The field keys holding a date or a date and time, by table key, of `tables` ({ key, fields: [{ key, type }] }). */
function datedFields(tables) {
  const keys = (table) => table.fields.filter((field) => !field.obsolete && DATED.has(field.type)).map((field) => field.key);
  return new Map(tables.map((table) => [table.key, new Set(keys(table))]));
}

const isDated = (value) => typeof value === "string" && dayAt(value) !== null;

/**
 * What's wrong with a template's `sampleDay` on its `tables`: none when its sample has no date, or it names a real day.
 * @param {{ key: string, sampleDay?: unknown, sample?: Record<string, object[]> }} template
 * @param {ReadonlyArray<{ key: string, fields: ReadonlyArray<{ key: string, type: string }> }>} tables
 */
export function sampleDayProblems(template, tables) {
  if (template.sampleDay !== undefined) {
    const given = template.sampleDay;
    const isDay = typeof given === "string" && given.length === 10 && dayAt(given) !== null;
    return isDay ? [] : [`${template.key}: sampleDay is the day its sample was written for, as "YYYY-MM-DD": ${JSON.stringify(given)} isn't`];
  }
  const dated = datedFields(tables);
  const datedIn = (tableKey, row) => Object.entries(row || {}).some(([key, value]) => dated.get(tableKey)?.has(key) && isDated(value));
  const rowsOf = (rows) => (Array.isArray(rows) ? rows : []);
  const hasDates = Object.entries(template.sample || {}).some(([tableKey, rows]) => rowsOf(rows).some((row) => datedIn(tableKey, row)));
  return hasDates ? [`${template.key}: its sample has dates, so it names the day they were written for, as "sampleDay": "YYYY-MM-DD"`] : [];
}

/** The whole days from `from` to `to`, both "YYYY-MM-DD". */
export const daysBetween = (from, to) => Math.round((dayAt(to) - dayAt(from)) / DAY_MS);

/** `value` with its day `days` on, the rest of it (a date and time's time) as it was. */
const movedBy = (value, days) => new Date(dayAt(value) + days * DAY_MS).toISOString().slice(0, 10) + value.slice(10);

/**
 * A sample with every date and date and time in `tables`' dated fields moved on by `days`, its links' dates with them,
 * so a link naming a record by its date still finds it. Values that aren't a day are left for the record's checks.
 * @param {Record<string, object[]>} sample
 * @param {ReadonlyArray<{ key: string, fields: ReadonlyArray<{ key: string, type: string, obsolete?: boolean }> }>} tables
 * @param {number} days
 */
export function movedSample(sample, tables, days) {
  if (!days || !Number.isFinite(days)) return sample;
  const dated = datedFields(tables);
  const move = (tableKey, values) => Object.fromEntries(Object.entries(values).map(([key, value]) => {
    if (value && typeof value === "object" && typeof value.sample === "string") return [key, move(value.sample, value)];
    return [key, dated.get(tableKey)?.has(key) && isDated(value) ? movedBy(value, days) : value];
  }));
  return Object.fromEntries(Object.entries(sample).map(([tableKey, rows]) => [tableKey, rows.map((row) => move(tableKey, row))]));
}
