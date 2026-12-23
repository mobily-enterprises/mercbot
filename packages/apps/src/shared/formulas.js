import { Environment, useOrderGuard } from "@mobily-enterprises/cel-js";
import { ratingText } from "./ratings.js";
import { durationText } from "./durations.js";
import { idOfValue, isMultiple, valuesIn } from "./multiple.js";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** A date pattern's letters, each read whole, longest first: "MMMM" is a month's name, never "MMM" and an "M". */
const DATE_LETTERS = /yyyy|MMMM|MMM|MM|EEEE|EEE|\bdd\b|\bd\b/gu;

/** Whether a value is a moment (a date and time, "2026-12-01T18:30:00Z") rather than a plain date. */
const isMoment = (raw) => /^\d{4}-\d{2}-\d{2}T/u.test(raw) && !Number.isNaN(Date.parse(raw));

// A date, or the day a moment (a date and time) falls on in the home's time zone, as every date function reads it.
function parseDate(text) {
  const raw = String(text || "");
  const day = isMoment(raw) ? homeDay(raw) : raw;
  const match = /^(\d{4})-(\d{2})-(\d{2})/u.exec(day);
  return match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) : null;
}

// A date in words ("d MMM yyyy"; "MMMM" its month in full, "MM" its number, "EEEE" and "EEE" its weekday, "dd" its day
// with two digits); a moment's time of day too ("HH:mm"), in the home's time zone. A plain date has no time of day, so
// its "HH:mm" (and what joins it) is left out. The letters are read in one pass, so a name put in is never read again.
function formatDate(text, pattern) {
  const date = parseDate(text);
  if (!date) return "";
  const raw = String(text);
  const moment = isMoment(raw);
  const clock = moment
    ? new Intl.DateTimeFormat("en-GB", { timeZone: homeZone(), hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(raw))
    : "";
  const timed = moment ? String(pattern).replace("HH:mm", clock) : String(pattern).replace(/[\s,]*HH:mm/u, "");
  const day = date.getUTCDate();
  const month = date.getUTCMonth();
  const parts = {
    yyyy: String(date.getUTCFullYear()),
    MMMM: MONTH_NAMES[month],
    MMM: MONTHS[month],
    MM: String(month + 1).padStart(2, "0"),
    EEEE: WEEKDAYS[date.getUTCDay()],
    EEE: WEEKDAYS[date.getUTCDay()].slice(0, 3),
    dd: String(day).padStart(2, "0"),
    d: String(day)
  };
  return timed.replace(DATE_LETTERS, (letters) => parts[letters]);
}

function yearsSince(text) {
  const date = parseDate(text);
  if (!date) return 0n;
  const now = parseDate(today());
  let years = now.getUTCFullYear() - date.getUTCFullYear();
  if (now.getUTCMonth() < date.getUTCMonth() || (now.getUTCMonth() === date.getUTCMonth() && now.getUTCDate() < date.getUTCDate())) {
    years -= 1;
  }
  return BigInt(Math.max(0, years));
}

function daysSince(text) {
  const date = parseDate(text);
  return date ? BigInt(Math.round((parseDate(today()).getTime() - date.getTime()) / 86400000)) : 0n;
}

const asDate = (date) => date.toISOString().slice(0, 10);

/** A date some days later (or earlier, for a negative number); "" for no date. */
function addDays(text, days) {
  const date = parseDate(text);
  if (!date) return "";
  date.setUTCDate(date.getUTCDate() + Number(days));
  return asDate(date);
}

/** A date some months later or earlier, kept within the month: 31 January plus one month is 28 or 29 February. */
function addMonths(text, months) {
  const date = parseDate(text);
  if (!date) return "";
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + Number(months));
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, last));
  return asDate(date);
}

/** Whole days from the first date to the second (negative when the second comes first); 0 without both. */
function daysBetween(from, to) {
  const start = parseDate(from);
  const end = parseDate(to);
  return start && end ? BigInt(Math.round((end.getTime() - start.getTime()) / 86400000)) : 0n;
}

/** The Monday of a date's week, and the first of its month. */
function startOfWeek(text) {
  const date = parseDate(text);
  if (!date) return "";
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return asDate(date);
}
function startOfMonth(text) {
  const date = parseDate(text);
  return date ? asDate(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1))) : "";
}

// The home's currency for its apps' money: the server answers it for the home a call works in (homeZone.js), a page for
// the home it shows (AppFrame). None until one is set, and money shows bare.
let currencyOf = () => null;
/** Where money learns the home's currency: a function answering its ISO 4217 code, such as "EUR", or null for none. */
export function useCurrencySource(source) {
  currencyOf = source;
}
let currencies = null;
/** Whether a code is a currency the system knows ("EUR", "AUD"): Intl.supportedValuesOf's, upper case. */
export function isCurrency(code) {
  currencies ??= new Set(Intl.supportedValuesOf("currency"));
  return typeof code === "string" && currencies.has(code);
}
// One formatter per currency ("" for none), each with two decimals as money is kept in whole cents.
// readable-check: allow no-process-state - per-process: a cache of number formatters, built from the currency's code alone
const moneyFormats = new Map();
const moneyFormat = () => {
  const code = currencyOf();
  const currency = isCurrency(code) ? code : "";
  if (!moneyFormats.has(currency)) {
    const style = currency ? { style: "currency", currency } : {};
    moneyFormats.set(currency, new Intl.NumberFormat("en", { ...style, minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  }
  return moneyFormats.get(currency);
};

// How far a date is from the home's today, in whole days (negative before it), or null for no date.
function daysFromToday(text) {
  const date = parseDate(text);
  return date ? Math.round((date.getTime() - parseDate(today()).getTime()) / 86400000) : null;
}

/**
 * A date in words, as a person says it of a due date: "Today", "Tomorrow", "Yesterday", "In 5 days" up to 14 days
 * ahead, "3 days late" before yesterday, and "on 16 Mar" beyond (with its year when it isn't this one); "" for no date.
 */
function dateWords(text) {
  const days = daysFromToday(text);
  if (days === null) return "";
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  if (days < 0) return `${-days} days late`;
  if (days <= 14) return `In ${days} days`;
  const date = parseDate(text);
  const sameYear = date.getUTCFullYear() === parseDate(today()).getUTCFullYear();
  return `on ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}${sameYear ? "" : ` ${date.getUTCFullYear()}`}`;
}

/**
 * A date's band, in the order a list grouped by it shows its headings (headingOrder): before today, today, the next 6
 * days, after them, and no date. "Tomorrow" and "Done" aren't bands dateBand gives: tomorrow comes after today for a
 * heading of its own, such as Calendar's `dateWords(day) == "Tomorrow" ? "Tomorrow" : dateBand(day)`, and done last, for
 * one such as `row.done ? "Done" : dateBand(row.due)`.
 */
export const DATE_BANDS = Object.freeze(["Overdue", "Today", "Tomorrow", "This week", "Later", "No date", "Done"]);
function dateBand(text) {
  const days = daysFromToday(text);
  if (days === null) return "No date";
  if (days < 0) return "Overdue";
  if (days === 0) return "Today";
  return days <= 6 ? "This week" : "Later";
}

/** The order a list's headings come in for its `groupBy`: the bands' when it uses dateBand, else null (first rows'). */
export const headingOrder = (groupBy) => (typeof groupBy === "string" && /\bdateBand\s*\(/u.test(groupBy) ? DATE_BANDS : null);

/** Money is stored in whole cents; this shows 123456 as "€1,234.56" in the home's currency, "1,234.56" without one. */
function formatMoney(cents) {
  const value = Number(cents) / 100 + 0; // + 0: an empty amount (-0, formulaValue) shows as 0.00
  return Number.isFinite(value) ? moneyFormat().format(value) : "";
}

/** The home's currency sign as a money box shows it before the amount typed ("€", "CHF"); "" without a currency. */
export function moneyPrefix() {
  return moneyFormat().formatToParts(0).find((part) => part.type === "currency")?.value ?? "";
}

/** A period's group as people read it (D-140): a week "Week of 23 Nov 2026", a month "Nov 2026", a year "2026". */
export function periodLabel(by, key) {
  const date = parseDate(key);
  if (!date) return key === null || key === undefined || key === "" ? "(none)" : String(key);
  const day = `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
  if (by === "year") return String(date.getUTCFullYear());
  if (by === "month") return `${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
  return by === "week" ? `Week of ${day}` : day;
}

/** The longest text a field holds: what a person types, and what a calculated field works out (D-78). */
export const TEXT_MAX = 10000;
/** Long notes (`longtext` fields) hold more than a text field. */
export const LONGTEXT_MAX = 20000;
/** Whether a field holds a record's file or picture (D-130): `{ path, name, size, type }`, which only an upload sets. */
export const isFileField = (field) => field?.type === "file" || field?.type === "image";
/**
 * A field as its values show: a lookup (D-334) as the field it shows (`shows`, the home's tables give it), text when it
 * shows nothing; any other as it is.
 */
export const fieldAsShown = (field) => (field?.type === "lookup" ? { ...field, type: field.options?.shows || "text" } : field);

// The home's time zone, which "today" is in: the server answers it for the home a call works in (homeZone.js), a page
// for the home it shows (useTimeZone). UTC until one is set.
let zoneOf = () => "UTC";
/** Where formulas learn the home's time zone: a function answering its IANA name, such as "Australia/Perth". */
export function useTimeZoneSource(source) {
  zoneOf = source;
}
/** The home's time zone as dates are read in it: UTC while none is set, or one the system doesn't know. */
const homeZone = () => {
  const zone = zoneOf() || "UTC";
  return isTimeZone(zone) ? zone : "UTC";
};

// A fixed day for "today", while an app's test that gives one runs (D-175, amended): none, otherwise.
let fixedDay = () => null;
/** Where formulas learn a fixed day for today(): a function answering "YYYY-MM-DD", or null for the real day. */
export function useDaySource(source) {
  fixedDay = source;
}

/** Whether a time zone is one the system knows ("Europe/Rome", "UTC"). */
export function isTimeZone(zone) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: String(zone) });
    return Boolean(zone);
  } catch {
    return false;
  }
}

/** The day (YYYY-MM-DD, like date fields) a date is, or a moment falls on in the home's time zone; "" for none. */
export function homeDay(value) {
  if (!value) return "";
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/u.test(text)) return text;
  return new Intl.DateTimeFormat("en-CA", { timeZone: homeZone(), year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date(text));
}

/** Today's date (YYYY-MM-DD, like date fields) in the home's time zone, and the current moment (ISO 8601). */
const today = () => fixedDay() || homeDay(new Date().toISOString());
/** Today as formulas read it (a test's fixed day, else the real one in the home's time zone): what a choice's stamp sets (D-334). */
export const homeToday = () => today();
const now = () => (fixedDay() ? `${fixedDay()}T12:00:00.000Z` : new Date().toISOString());
/** The moment as formulas read it (noon on a test's fixed day, else now): what a choice's stamp sets a date and time to. */
export const homeNow = () => now();

// An empty field is neither before nor after anything (D-205, amended): `hours < 5.0` and `due < "2026-12-01"` leave a
// record without one out, as SQL's comparison with null does, and so their negations keep it. It is still 0 or "" to
// arithmetic and ==. A field read (`hours`, `row.due`) is empty when it reads "" or -0, which formulaValue gives an empty
// number or amount so it can be told from a 0 typed in.
const READS = new Set(["id", ".", ".?", "[]"]);
const emptyRead = (value, node) => (value === "" || Object.is(value, -0)) && READS.has(node?.op);
useOrderGuard((left, right, ast) => !emptyRead(left, ast?.args?.[0]) && !emptyRead(right, ast?.args?.[1]));

// Every formula runs in a copy of this environment: CEL plus our few functions. Its size is bounded and it always
// finishes, but list macros and matches can still take long on long values (calculated fields refuse them, D-78).
const baseEnvironment = new Environment({ limits: { maxAstNodes: 500, maxDepth: 40 } })
  .registerFunction("today(): string", today)
  .registerFunction("now(): string", now)
  .registerFunction("formatDate(string, string): string", formatDate)
  .registerFunction("yearsSince(string): int", yearsSince)
  .registerFunction("daysSince(string): int", daysSince)
  .registerFunction("addDays(string, int): string", addDays)
  .registerFunction("addDays(string, double): string", (text, days) => addDays(text, Math.trunc(days)))
  .registerFunction("addMonths(string, int): string", addMonths)
  .registerFunction("addMonths(string, double): string", (text, months) => addMonths(text, Math.trunc(months)))
  .registerFunction("daysBetween(string, string): int", daysBetween)
  .registerFunction("startOfWeek(string): string", startOfWeek)
  .registerFunction("startOfMonth(string): string", startOfMonth)
  .registerFunction("dateWords(string): string", dateWords)
  .registerFunction("dateBand(string): string", dateBand)
  .registerFunction("formatMoney(double): string", formatMoney);

// Names a script function can't take: ours above and CEL's own.
export const BUILT_IN_FUNCTIONS = new Set([
  "today",
  "now",
  "formatDate",
  "yearsSince",
  "daysSince",
  "addDays",
  "addMonths",
  "daysBetween",
  "startOfWeek",
  "startOfMonth",
  "dateWords",
  "dateBand",
  "formatMoney",
  "size",
  "has",
  "int",
  "uint",
  "double",
  "string",
  "bytes",
  "bool",
  "dyn",
  "type",
  "duration",
  "timestamp",
  "matches",
  "contains",
  "startsWith",
  "endsWith",
  "lowerAscii",
  "upperAscii",
  "trim",
  "split",
  "join",
  "all",
  "exists",
  "exists_one",
  "map",
  "filter",
  "in"
]);

/** Formula values (CEL ints, maps) as plain JSON, as scripts take them. */
export function jsonValue(value) {
  if (typeof value === "bigint") return Number(value);
  if (value instanceof Map) return Object.fromEntries([...value].map(([key, item]) => [key, jsonValue(item)]));
  if (Array.isArray(value)) return value.map(jsonValue);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, jsonValue(item)]));
  return value === undefined ? null : value;
}

// readable-check: allow no-process-state - per-process: a cache of formula environments built from code
const environments = new Map();

/**
 * variables: { name: schemaObject | typeString }. functions (an app's script functions, D-35):
 * { id, list: [{ name, arity, call(...args) }] }; `id` changes whenever any of them does.
 */
export function environmentFor(variables, functions = null) {
  return environmentAt(keyOf(JSON.stringify(variables), functions), variables, functions);
}

// An environment's key: its variables written out (`written`) and its functions' id.
function keyOf(written, functions) {
  return `${written}\u0000${functions?.id ?? ""}`;
}

function environmentAt(key, variables, functions) {
  if (!environments.has(key)) {
    if (environments.size > 2000) environments.clear();
    const environment = baseEnvironment.clone();
    for (const [name, type] of Object.entries(variables)) {
      if (typeof type === "string") {
        environment.registerVariable(name, type);
      } else {
        environment.registerVariable({ name, schema: type });
      }
    }
    for (const fn of functions?.list || []) {
      environment.registerFunction(`${fn.name}(${Array.from({ length: fn.arity }, () => "dyn").join(", ")}): dyn`, (...args) =>
        fn.call(...args.map(jsonValue)));
    }
    environments.set(key, environment);
  }
  return environments.get(key);
}

export const isFormula = (value) => typeof value === "string" && value.startsWith("=");

// readable-check: allow no-process-state - per-process: a cache of parsed formulas
const parsed = new Map();

export function evaluateFormula(variables, source, context, functions = null) {
  const key = keyOf(JSON.stringify(variables), functions); // written out once, for the environment and its parse
  const cacheKey = `${key}\u0000${source}`;
  if (!parsed.has(cacheKey)) {
    if (parsed.size > 20000) parsed.clear();
    parsed.set(cacheKey, environmentAt(key, variables, functions).parse(source.slice(1)));
  }
  return parsed.get(cacheKey)(context);
}

function checkedIn(environment, source) {
  const result = environment.check(source.slice(1));
  return result.valid ? { type: result.type } : { error: String(result.error?.message || result.error).split("\n")[0] };
}

export function checkFormula(variables, source, functions = null) {
  return checkedIn(environmentFor(variables, functions), source);
}

/**
 * checkFormula and environmentFor for one walk that never changes a variables object once it has used it (the save
 * check's walk of a screen, check.js): each object is written out once for its environments' keys, not once a formula.
 * Its memory is the walk's, gone with it.
 */
export function formulaChecker() {
  const written = new WeakMap();
  const environment = (variables, functions = null) => {
    if (!written.has(variables)) written.set(variables, JSON.stringify(variables));
    return environmentAt(keyOf(written.get(variables), functions), variables, functions);
  };
  return Object.freeze({
    environment,
    check: (variables, source, functions = null) => checkedIn(environment(variables, functions), source)
  });
}

export { formatDate, formatMoney };

/** CEL ints are BigInts; pages show plain values. */
export function plainValue(value) {
  if (typeof value === "bigint") return Number(value);
  return value;
}

// The field types formulas read as numbers: a rating is its number of stars, a duration its minutes (D-334).
const NUMBER_TYPES = new Set(["number", "money", "rating", "duration"]);

/**
 * A field's value as formulas see it: empty values typed (0, false or ""), numbers as numbers,
 * links as the linked record's id. Server and screens build formula records with this. An empty number, amount or
 * rating is -0: 0 to arithmetic, == and what's shown, but not before or after anything (useOrderGuard above).
 */
export function formulaValue(field, value) {
  field = fieldAsShown(field);
  if (field.type === "tags") return Array.isArray(value) ? value.map(String) : [];
  // A field holding several people or records (D-334): the list of their ids; several files, the list of their names.
  if (isMultiple(field)) return valuesIn(field, value).map((each) => (isFileField(field) ? String(each?.name ?? "") : idOfValue(each)));
  // A file as formulas see it: its name ("" for none); its path is for screens, not formulas.
  if (isFileField(field)) return value?.name ? String(value.name) : "";
  const plain = value && typeof value === "object" ? value.id : value;
  if (plain === null || plain === undefined) return NUMBER_TYPES.has(field.type) ? -0 : field.type === "yesno" ? false : "";
  // + 0: a stored value is never the -0 that means empty.
  return NUMBER_TYPES.has(field.type) ? Number(plain) + 0 : plain;
}

/**
 * A progress bar's value out of its most (D-143), as a whole percentage from 0 to 100: 0 for nothing to count, a most
 * of 0 included, as screens and app_try show it. `most` is 100 unless given.
 */
export function progressPercent(done, most = 100) {
  const value = Number(done);
  const top = Number(most);
  return top > 0 && Number.isFinite(value) ? Math.min(100, Math.max(0, Math.round((value / top) * 100))) : 0;
}

/**
 * A number as shown: a whole one as it is, any other at most 10 significant digits (and its whole part), so arithmetic's
 * noise (0.1 + 0.2 = 0.30000000000000004) never shows.
 */
const shownNumber = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number) || Number.isInteger(number)) return String(value);
  return String(Math.abs(number) >= 1e10 ? Math.round(number) : Number(number.toPrecision(10)));
};

/**
 * How a plain field value is shown, by type: screens show it so, and so does a Builder trying a draft (trial.js). A
 * moment is in `timeZone` when given (a record's document, in the home's), else in the reader's own (a server's own).
 * @param {object} field
 * @param {unknown} value
 * @param {{ timeZone?: string }} [shown]
 */
export function showValue(field, value, { timeZone } = {}) {
  if (value === null || value === undefined || value === "") return "—";
  if (!field) return String(value);
  field = fieldAsShown(field);
  // A field holding several (D-334): each shown as a single one is, together.
  if (isMultiple(field)) {
    const single = { ...field, options: { ...field.options, multiple: false } };
    return valuesIn(field, value).map((each) => showValue(single, each, { timeZone })).join(", ") || "—";
  }
  if (field.type === "person") {
    if (typeof value !== "object") return value; // history and audit keep the member's id
    return value.label ?? "—";
  }
  if (field.type === "tags") return Array.isArray(value) && value.length ? value.join(", ") : "—";
  if (isFileField(field)) return value?.name ?? "—";
  if (field.type === "datetime") {
    const moment = new Date(value);
    return Number.isNaN(moment.getTime()) ? String(value) : moment.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", ...(timeZone ? { timeZone } : {}) });
  }
  if (field.type === "link") {
    if (typeof value !== "object") return `#${value}`; // history and audit keep the linked record's id
    // A visitor gets no label for a record they may not read (D-66).
    if (value.label === null || value.label === undefined) return "—";
    return value.obsolete ? `${value.label} (obsolete)` : value.label;
  }
  if (field.type === "money") return formatMoney(value);
  if (field.type === "rating") return ratingText(field, value);
  if (field.type === "duration") return durationText(value);
  if (field.type === "date") return formatDate(value, "d MMM yyyy");
  if (field.type === "yesno") return value ? "Yes" : "No";
  if (field.type === "number" && typeof value === "number") return shownNumber(value);
  // A colour (D-334) by its name as people write it: "orange" is Orange.
  if (field.type === "colour") return String(value).charAt(0).toUpperCase() + String(value).slice(1);
  return String(value);
}

/**
 * A record as a screen got it (by field name, links as { id, label }) as formulas see it, without
 * removed fields; no record gives every field's empty value, as a new form's does. Screens build
 * their formula records so, and so does a Builder trying a draft (trial.js).
 */
export function formulaRecord(table, record) {
  if (!table) return {};
  const out = { id: String(record?.id ?? "") };
  for (const field of table.fields) if (!field.obsolete) out[field.key] = formulaValue(field, record?.[field.key]);
  return out;
}

/** A setting that is a plain field reference, such as "=row.email": it shows by the field's type. */
export const FIELD_REFERENCE = /^=(?:row|form|data\.\w+)\.(\w+)$/u;
// A part pointing at a field that has been removed still holds the field's id; screens skip it.
const REMOVED_FIELD = /\bf_[0-9a-z]{16}\b/u;
export const refersToRemovedField = (setting) => typeof setting === "string" && REMOVED_FIELD.test(setting);

/** A formula that reads nothing but our functions, like "=today()": the same for whoever runs it. */
export const isFixedFormula = (value) => isFormula(value) && !checkFormula({}, value).error;

const CEL_TYPES = {
  text: "string",
  email: "string",
  phone: "string",
  choice: "string",
  date: "string",
  link: "string",
  number: "double",
  money: "double",
  yesno: "bool",
  person: "string",
  url: "string",
  longtext: "string",
  tags: "list<string>",
  datetime: "string",
  file: "string",
  image: "string",
  sequence: "string",
  address: "string",
  colour: "string",
  rating: "double",
  duration: "double",
  time: "string"
};

/** A table's record as formulas see it: each live field's name and CEL type, and the id. */
export function celSchema(table) {
  const schema = { id: "string" };
  // A lookup (D-334) reads as the field it shows, or as whatever it holds when the tables don't say.
  // A field holding several people or records (D-334) reads as the list of their ids, one holding several files as their names.
  for (const field of table.fields) {
    if (field.obsolete) continue;
    schema[field.key] = field.type === "lookup" ? CEL_TYPES[field.options?.shows] || "dyn" : isMultiple(field) ? "list<string>" : CEL_TYPES[field.type] || "string";
  }
  return schema;
}

/** A public screen's visitor, as its formulas and visitor access see them. */
export const VISITOR = { signedIn: "bool", email: "string" };
/**
 * The member using a screen of their home's app, as its formulas see them: `assignee == me.id` is "mine", and
 * `me.role` ("owner", "admin" or "member") their role in the home, so a part or a navigation item shows only to the
 * roles it's for.
 */
export const ME = { id: "string", name: "string", role: "string" };
