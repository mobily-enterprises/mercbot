// Field values, checked by type before anything is written (D-35). Every write path — screens,
// the Data tab, bots, imports — goes through here via the data gate.
import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { isCalculated, isRollup, isSequence } from "../shared/calculated.js";
import { isLookup } from "../shared/lookups.js";
import { LONGTEXT_MAX, TEXT_MAX } from "../shared/formulas.js";
import { limitProblem } from "../shared/fieldChecks.js";
import { COLOUR_NAMES } from "../shared/theme/index.js";
import { ratingStars } from "../shared/ratings.js";
import { durationMinutes, timeOfDay } from "../shared/durations.js";
import { FILES_MAX, MULTIPLE_MAX, idOfValue, isMultiple } from "../shared/multiple.js";
// People's patterns run on re2 everywhere on the server, from the first module the gate loads.
import "./patterns.js";

/** A refusal of a value, a record or an app action, which the apps routes answer with its status, message and code. */
export class GateError extends AppError {
  /**
   * @param {number} status The HTTP status the route answers with.
   * @param {string} message The sentence the person sees.
   * @param {{ code: string, params?: object }} options The refusal's own code, and the values its sentence names.
   */
  constructor(status, message, options) {
    super(status, message, options);
    this.name = "GateError";
  }
}

/**
 * Whether an error is a refusal (a 4xx: the caller's input or permission, said in words for them to act on), rather than
 * the server's own failure, which stays itself.
 */
export const isRefusal = (error) => Number.isInteger(error?.statusCode) && error.statusCode < 500;

/**
 * A page's `before` (a history's, Activity's or version list's: the id of the last entry shown, from a request's query),
 * as an id, or null for the first page; anything that isn't an id is refused here, never handed to the database (`what`:
 * the entry it names, as the refusal says it).
 * @param {unknown} before
 * @param {string} what
 */
export function pageBefore(before, what) {
  if (before === null || before === undefined || before === "") return null;
  if (!/^[1-9]\d{0,17}$/u.test(String(before))) {
    throw new GateError(400, `That isn't ${what} to read before.`, { code: "apps_page_before_invalid" });
  }
  return String(before);
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/u;
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/u;
const URL_START = /^https?:\/\/[^\s/$.?#][^\s]*$/iu;
/** A tag is at most this long, and a tags field holds at most this many. */
export const TAG_MAX = 80;
export const TAGS_MAX = 50;
/**
 * A record's file as the data gate stores it after writing it to Database files (attachFile): only the gate makes
 * one, marked so, since a value someone sends could name any path.
 */
export const STORED_FILE = Symbol("stored record file");
/**
 * A file a change keeps from the list of files its record holds (D-334), named by its place as a form reads it back:
 * the gate swaps it for the record's own as the change goes in (heldFiles.js), and refuses one the record doesn't hold.
 * It names no place itself (its only key is this symbol), so nothing stored from one ever reaches a file.
 */
export const KEPT_FILE = Symbol("kept record file");
/** Every file a field's record holds now, kept first on the list: how a file is added onto one (attachFile). */
export const ALL_HELD = Symbol("every file the record holds");
/** A file value that isn't one the gate wrote or the record holds, refused as anyone naming a place is. */
export const fileFromUpload = (field) =>
  new GateError(400, `${field.label}: add a file by uploading it, or a bot passing one it has.`, {
    code: "apps_value_file_from_upload",
    params: { field: field.label }
  });
const empty = (value) => value === null || value === undefined || value === "";

function validDate(text) {
  const match = DATE.exec(text);
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return (
    date.getUTCFullYear() === Number(match[1]) && date.getUTCMonth() === Number(match[2]) - 1 && date.getUTCDate() === Number(match[3])
  );
}

/**
 * A value of a field holding several (D-334) as stored: a list of its single values, each cleaned as the field's one
 * would be, once each in the order given (a person's or record's id compared as stored), at most MULTIPLE_MAX; a text
 * "a, b" as a sheet gives it; null for none.
 */
function cleanValuesOf(field, value) {
  const given = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [value];
  const single = { ...field, options: { ...field.options, multiple: false } };
  const cleaned = given.map((item) => (typeof item === "string" ? item.trim() : item)).filter((item) => !empty(item)).map((item) => cleanValueOf(single, item));
  const values = [...new Map(cleaned.map((item) => [idOfValue(item), item])).values()];
  if (values.length > MULTIPLE_MAX) {
    throw new GateError(400, `${field.label}: at most ${MULTIPLE_MAX}.`, { code: "apps_value_many_too_many", params: { field: field.label, max: MULTIPLE_MAX } });
  }
  return values.length ? values : null;
}

/**
 * A list of files (D-334) as a change gives it: each new one the gate wrote (attachFile), and each kept one, named by
 * the place a read gave it ({ path }), as a kept file (KEPT_FILE) for the gate to swap for the record's own; once each,
 * at most FILES_MAX; null for none. Anything else names a place, which nobody may.
 */
function cleanFilesOf(field, value) {
  const single = { ...field, options: { ...field.options, multiple: false } };
  const files = new Map();
  for (const item of Array.isArray(value) ? value : [value]) {
    if (empty(item)) continue;
    let file = item;
    if (item[STORED_FILE]) {
      file = cleanValueOf(single, item);
    } else if (item[KEPT_FILE] === undefined) {
      if (typeof item !== "object" || typeof item.path !== "string" || !item.path) throw fileFromUpload(field);
      file = { [KEPT_FILE]: item.path };
    }
    files.set(file[KEPT_FILE] ?? file.path, file);
  }
  if (files.size > FILES_MAX) throw filesTooMany(field);
  return files.size ? [...files.values()] : null;
}

/** A list of files longer than a field holds. */
export const filesTooMany = (field) =>
  new GateError(400, `${field.label}: at most ${FILES_MAX} files.`, { code: "apps_value_files_too_many", params: { field: field.label, max: FILES_MAX } });

/** A value as its field's type stores it (null for empty), or throws a GateError naming the field. */
export function cleanValueOf(field, value) {
  /**
   * Refuses the value, naming its field first.
   * @param {string} message What is wrong with it.
   * @param {string} code The refusal's own code.
   * @param {object} [params] The values the sentence names besides the field.
   */
  const fail = (message, code, params) => {
    throw new GateError(400, `${field.label}: ${message}`, { code, params: { field: field.label, ...params } });
  };
  if (empty(value)) return null;
  if (isMultiple(field)) return field.type === "file" || field.type === "image" ? cleanFilesOf(field, value) : cleanValuesOf(field, value);
  switch (field.type) {
    // A sequence field's number as the gate wrote it ("INV-1001") is text, which a filter compares as given.
    // An address (D-334) is text, its line breaks kept: what a map is asked for is worked out as it shows (addresses.js).
    case "text":
    case "phone":
    case "sequence":
    case "address": {
      const text = String(value);
      if (text.length > TEXT_MAX) fail(`at most ${TEXT_MAX} characters.`, "apps_value_too_long", { max: TEXT_MAX });
      return text;
    }
    case "email": {
      const text = String(value).trim();
      if (!EMAIL.test(text)) fail("not a valid email address.", "apps_value_email_invalid");
      return text;
    }
    case "choice": {
      const text = String(value);
      if (!field.options?.choices?.includes(text)) {
        const choices = (field.options?.choices || []).join(", ");
        fail(`must be one of: ${choices}.`, "apps_value_choice_unknown", { choices });
      }
      return text;
    }
    case "number": {
      const number = typeof value === "number" ? value : Number(String(value).trim());
      if (!Number.isFinite(number)) fail("must be a number.", "apps_value_number_invalid");
      return number + 0; // + 0: a "-0" typed is 0, not the -0 formulas read as empty (formulaValue)
    }
    case "money": {
      const cents = typeof value === "number" ? value : Number(String(value).trim());
      if (!Number.isSafeInteger(cents)) fail("must be a whole number of cents.", "apps_value_cents_invalid");
      return cents + 0;
    }
    case "rating": {
      // A whole number of stars, from 1 to the field's own (D-334): no stars is no rating, left empty.
      const stars = ratingStars(field);
      const number = typeof value === "number" ? value : Number(String(value).trim());
      if (!Number.isInteger(number) || number < 1 || number > stars) fail(`must be a whole number of stars from 1 to ${stars}.`, "apps_value_rating_invalid", { max: stars });
      return number;
    }
    // A duration as whole minutes and a time of day as "HH:MM" (D-334), from the ways people type them.
    case "duration": {
      const minutes = durationMinutes(value);
      if (minutes === null) fail("must be a duration like 1h30, 90 or 1:30.", "apps_value_duration_invalid");
      return minutes;
    }
    case "time": {
      const time = timeOfDay(value);
      if (time === null) fail("must be a time of day like 14:30.", "apps_value_time_invalid");
      return time;
    }
    case "date": {
      const text = String(value).trim();
      if (!validDate(text)) fail("must be a date like 2026-10-28.", "apps_value_date_invalid");
      return text;
    }
    case "yesno":
      if (typeof value === "boolean") return value;
      if (value === "true" || value === "false") return value === "true";
      return fail("must be yes or no.", "apps_value_yesno_invalid");
    case "link":
      return String(typeof value === "object" ? value.id : value);
    case "person": {
      // A member of the home, by their user id ({ id } as a record reads it back); the gate checks they're in the home.
      const id = String(typeof value === "object" ? value.id : value).trim();
      if (!/^\d{1,20}$/u.test(id)) fail("must be someone in this home.", "apps_value_person_invalid");
      return id;
    }
    case "url": {
      const text = String(value).trim();
      if (text.length > TEXT_MAX || !URL_START.test(text)) fail("must be a web address starting with https://.", "apps_value_url_invalid");
      return text;
    }
    case "colour": {
      // One of the palette's named colours (D-334), in lower case, as an avatar's and a chip's colour take it.
      const name = String(value).trim().toLowerCase();
      if (!COLOUR_NAMES.includes(name)) fail(`must be one of: ${COLOUR_NAMES.join(", ")}.`, "apps_value_colour_unknown", { colours: COLOUR_NAMES.join(", ") });
      return name;
    }
    case "longtext": {
      const text = String(value);
      if (text.length > LONGTEXT_MAX) fail(`at most ${LONGTEXT_MAX} characters.`, "apps_value_too_long", { max: LONGTEXT_MAX });
      return text;
    }
    case "tags": {
      // A list of tags, or "a, b" as a sheet or a person types it: trimmed, each once, in the order given.
      const given = Array.isArray(value) ? value : String(value).split(",");
      const tags = [...new Set(given.map((tag) => String(tag ?? "").trim()).filter(Boolean))];
      if (tags.length > TAGS_MAX) fail(`at most ${TAGS_MAX} tags.`, "apps_value_tags_too_many", { max: TAGS_MAX });
      const long = tags.find((tag) => tag.length > TAG_MAX);
      if (long) fail(`a tag is at most ${TAG_MAX} characters.`, "apps_value_tag_too_long", { max: TAG_MAX });
      const allowed = field.options?.choices;
      const unknown = allowed?.length ? tags.filter((tag) => !allowed.includes(tag)) : [];
      if (unknown.length) {
        fail(`must be among: ${allowed.join(", ")}.`, "apps_value_tag_unknown", { choices: allowed.join(", "), tags: unknown.join(", ") });
      }
      return tags.length ? tags : null;
    }
    case "file":
    case "image": {
      // Set only by attachFile, which writes the file to Database files first; anything else sent here is refused.
      if (!value[STORED_FILE]) throw fileFromUpload(field);
      const { path, name, size, type } = value;
      return { path: String(path), name: String(name), size: Number(size), type: String(type || "") };
    }
    case "datetime": {
      // A moment, with its zone: kept as the same instant in UTC.
      const text = String(value instanceof Date ? value.toISOString() : value).trim();
      // The calendar day as written must exist (Date would roll 30 February over into March).
      const moment = DATETIME.test(text) && validDate(text.slice(0, 10)) ? new Date(text) : null;
      if (!moment || Number.isNaN(moment.getTime())) fail("must be a date and time like 2026-11-24T09:30:00Z.", "apps_value_datetime_invalid");
      return moment.toISOString();
    }
    default:
      // The registry only stores known types, so this is a broken table, not a refusal.
      throw new Error(`${field.label} has an unknown type "${field.type}".`);
  }
}

/**
 * Maps input keyed by field id or key to cleaned values keyed by field id. `creating` also
 * enforces required fields that weren't given.
 */
export function cleanRecord(table, input = {}, { creating = false } = {}) {
  const byId = new Map(table.fields.map((field) => [field.id, field]));
  const byKey = new Map(table.fields.filter((field) => !field.obsolete).map((field) => [field.key, field]));
  const values = {};
  for (const [name, value] of Object.entries(input)) {
    if (name === "id") continue;
    const field = byId.get(name) || byKey.get(name);
    if (!field) {
      throw new GateError(400, `${table.label} has no field "${name}".`, {
        code: "apps_record_field_unknown",
        params: { table: table.label, field: name }
      });
    }
    if (field.obsolete) {
      throw new GateError(400, `${field.label} has been removed and can't be changed.`, {
        code: "apps_field_removed",
        params: { field: field.label }
      });
    }
    if (isCalculated(field)) {
      throw new GateError(400, `${field.label} is calculated from the record's other fields, so it can't be set.`, {
        code: "apps_field_calculated",
        params: { field: field.label }
      });
    }
    if (isRollup(field)) {
      throw new GateError(400, `${field.label} adds up the records linked to this one, so it can't be set: change those records.`, {
        code: "apps_field_rollup",
        params: { field: field.label }
      });
    }
    if (isSequence(field)) {
      throw new GateError(400, `${field.label} is numbered by the app as each record is made, so it can't be set.`, {
        code: "apps_field_sequence",
        params: { field: field.label }
      });
    }
    if (isLookup(field)) {
      const link = table.fields.find((entry) => entry.id === field.options?.link);
      throw new GateError(400, `${field.label} is looked up from the record ${link?.label ?? "its link"} links to, so it can't be set: change that record.`, {
        code: "apps_field_lookup",
        params: { field: field.label, link: link?.label ?? null }
      });
    }
    const cleaned = cleanValueOf(field, value);
    const broken = limitProblem(field, cleaned);
    if (broken) throw new GateError(400, `${field.label}: ${broken}`, { code: "apps_value_out_of_range", params: { field: field.label } });
    // A new record holds no files yet, so it keeps none (D-334): its files go on once it exists.
    if (creating && Array.isArray(cleaned) && cleaned.some((file) => file?.[KEPT_FILE] !== undefined)) throw fileFromUpload(field);
    if (cleaned === null && field.options?.required) {
      throw new GateError(400, `${field.label} is required.`, { code: "apps_field_required", params: { field: field.label } });
    }
    values[field.id] = cleaned;
  }
  if (creating) {
    for (const field of table.fields) {
      if (!field.obsolete && field.options?.required && (values[field.id] === undefined || values[field.id] === null)) {
        throw new GateError(400, `${field.label} is required.`, { code: "apps_field_required", params: { field: field.label } });
      }
    }
  }
  return values;
}
