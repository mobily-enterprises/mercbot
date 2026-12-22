// Repeating records (D-334): a table's `repeat` makes each of its records, once done, the start of the next one. It
// names the record's date field, how often it repeats (`every`: a whole number, or a number field saying it), in what
// unit (`unit`: day, week, month or year, or a choice field whose words say it) and what makes a record done (`done`: a
// yes/no field, ticked, or a choice field at one of its values, "status=Done"). The Builder writes it by names; the
// registry keeps it by field ids (`{ date, every, unit, done: { field, value } }`), so renames never touch it, and adds
// the table's Previous field, the link from each next record to the one it follows (`PREVIOUS_KEY`).

export const REPEAT_UNITS = Object.freeze(["day", "week", "month", "year"]);
export const PREVIOUS_KEY = "previous";
// The most units one repeat moves a date on.
const EVERY_MAX = 1000;
const DATE_TYPES = new Set(["date", "datetime"]);

/** The unit a choice's words say ("Weekly", "every month", "Years"), or null for words that name none. */
export function unitOf(words) {
  const text = String(words ?? "").trim().toLowerCase();
  if (/\b(day|days|daily)\b/u.test(text)) return "day";
  if (/\b(week|weeks|weekly)\b/u.test(text)) return "week";
  if (/\b(month|months|monthly)\b/u.test(text)) return "month";
  if (/\b(year|years|yearly|annual|annually)\b/u.test(text)) return "year";
  return null;
}

const daysIn = (year, monthIndex) => new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();

/**
 * `date` ("2027-01-31", or a date and time, "2027-01-31T09:30:00.000Z") moved on `every` units: a month or a year on
 * keeps the day of the month where the month has it, else takes its last day (31 January, a month on, is 28 February).
 * A date and time keeps its time of day. Null for a value that isn't a date.
 */
export function movedOn(date, every, unit) {
  const text = String(date ?? "");
  const moment = new Date(/^\d{4}-\d{2}-\d{2}$/u.test(text) ? `${text}T00:00:00.000Z` : text);
  if (!text || Number.isNaN(moment.getTime())) return null;
  const [year, month, day] = [moment.getUTCFullYear(), moment.getUTCMonth(), moment.getUTCDate()];
  const months = unit === "month" ? every : unit === "year" ? every * 12 : 0;
  const days = unit === "day" ? every : unit === "week" ? every * 7 : 0;
  const target = new Date(Date.UTC(year, month + months, 1));
  const kept = Math.min(day, daysIn(target.getUTCFullYear(), target.getUTCMonth()));
  const moved = new Date(moment.getTime());
  moved.setUTCFullYear(target.getUTCFullYear(), target.getUTCMonth(), kept + days);
  return /^\d{4}-\d{2}-\d{2}$/u.test(text) ? moved.toISOString().slice(0, 10) : moved.toISOString();
}

/**
 * A repeat as the Builder writes it (by field names) checked against `fields`, the table's as they will be, and stored
 * by ids: `{ repeat }`, or `{ problem }` saying what's wrong in words.
 */
export function repeatByIds(given, fields) {
  if (!given || typeof given !== "object" || Array.isArray(given)) return { problem: "write it as { date, every, unit, done }." };
  const live = fields.filter((field) => !field.obsolete);
  const named = (key) => live.find((field) => field.key === String(key ?? ""));
  const date = named(given.date);
  if (!date || !DATE_TYPES.has(date.type)) return { problem: `its date must be a date field of the table, and ${given.date ?? "nothing"} isn't.` };
  const literal = Number(given.every);
  const everyField = named(given.every);
  let every = null;
  if (Number.isInteger(literal) && literal >= 1 && literal <= EVERY_MAX) every = literal;
  else if (everyField && everyField.type === "number") every = everyField.id;
  if (every === null) return { problem: `its every must be a whole number from 1 to ${EVERY_MAX}, or a number field of the table.` };
  const unitField = named(given.unit);
  const unit = REPEAT_UNITS.includes(String(given.unit)) ? String(given.unit) : unitField?.type === "choice" ? unitField.id : null;
  if (!unit) return { problem: `its unit must be one of ${REPEAT_UNITS.join(", ")}, or a choice field of the table.` };
  const [doneKey, ...valueParts] = String(given.done ?? "").split("=");
  const doneField = named(doneKey.trim());
  const value = valueParts.join("=").trim();
  let done = null;
  if (doneField?.type === "yesno" && !valueParts.length) done = { field: doneField.id, value: true };
  else if (doneField?.type === "choice" && (doneField.options?.choices || []).includes(value)) done = { field: doneField.id, value };
  if (!done) return { problem: "its done must be a yes/no field of the table, or a choice field and one of its choices, as \"status=Done\"." };
  return { repeat: { date: date.id, every, unit, done } };
}

/** A stored repeat by the table's field names, as the Builder writes it; null for a table that doesn't repeat. */
export function repeatByNames(table) {
  const repeat = table?.repeat;
  if (!repeat) return null;
  const keyOf = (id) => table.fields.find((field) => field.id === id)?.key ?? id;
  const doneKey = keyOf(repeat.done?.field);
  return {
    date: keyOf(repeat.date),
    every: typeof repeat.every === "number" ? repeat.every : keyOf(repeat.every),
    unit: REPEAT_UNITS.includes(repeat.unit) ? repeat.unit : keyOf(repeat.unit),
    done: repeat.done?.value === true ? doneKey : `${doneKey}=${repeat.done?.value}`
  };
}

/** Whether a record's values (by field id) are done by its table's repeat. */
export const isDone = (repeat, values) => values[repeat.done.field] === repeat.done.value;

/** How often a record repeats, by its values: `{ every, unit }`, or null when its own fields say no number or unit. */
export function cadenceOf(repeat, values) {
  const every = typeof repeat.every === "number" ? repeat.every : Number(values[repeat.every]);
  const unit = REPEAT_UNITS.includes(repeat.unit) ? repeat.unit : unitOf(values[repeat.unit]);
  return Number.isInteger(every) && every >= 1 && every <= EVERY_MAX && unit ? { every, unit } : null;
}
