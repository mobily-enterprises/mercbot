import { ME, checkFormula, evaluateFormula, formatMoney, isFormula, jsonValue } from "./formulas.js";
import { durationText } from "./durations.js";

// A field's own checks (D-140), besides its type and `required`: `min` and `max` for a number, an amount (in cents), a
// date ("YYYY-MM-DD"), a duration (in minutes) or a time of day ("HH:MM", D-334); `pattern` for a text or phone field
// (the whole value must match it, `patternMessage` says what is wanted, e.g. "a postcode like 6000"); `unique` for a
// text, email, phone, web address or number field (no two live records share a value; text compares without case, kept
// by the database: server/anyapi.js uniqueDeclaration). The browser warns as people type; the data gate, and for unique
// the database, refuses.
// The server runs patterns on a linear-time engine (RE2, `server/patterns.js`), so no pattern can hold it up whatever
// the value; a browser runs them on its own RegExp, which only checks what its own person types.
export const LIMITED_TYPES = new Set(["number", "money", "date", "duration", "time"]);
export const PATTERN_TYPES = new Set(["text", "phone"]);
export const UNIQUE_TYPES = new Set(["text", "email", "phone", "url", "number"]);
// Unique values that compare without case.
export const CASELESS_TYPES = new Set(["text", "email", "url"]);
const PATTERN_MAX = 200;

const shown = (field, value) => (field.type === "money" ? formatMoney(value) : field.type === "duration" ? durationText(value) : String(value));
// readable-check: allow no-process-state - per-process: a cache of compiled field patterns
const compiled = new Map();
let compilePattern = (source) => new RegExp(source, "u");
/** Where patterns are compiled: a function taking a pattern and answering something with `test(text)` (the server's RE2). */
export function usePatternEngine(compile) {
  compilePattern = compile;
  compiled.clear();
}
const anchored = (source) => `^(?:${source})$`;
const patternOf = (source) => {
  if (!compiled.has(source)) compiled.set(source, compilePattern(anchored(source)));
  return compiled.get(source);
};

/** Why a value, as stored (a number, cents, "YYYY-MM-DD" or text), breaks its field's min, max or pattern; else "". */
export function limitProblem(field, value) {
  const options = field?.options || {};
  if (value === null || value === undefined || value === "") return "";
  if (LIMITED_TYPES.has(field.type)) {
    if (options.min !== undefined && options.min !== null && value < options.min) return `must be at least ${shown(field, options.min)}.`;
    if (options.max !== undefined && options.max !== null && value > options.max) return `must be at most ${shown(field, options.max)}.`;
  }
  if (PATTERN_TYPES.has(field.type) && options.pattern && !patternOf(options.pattern).test(String(value))) {
    return options.patternMessage ? `should be ${options.patternMessage}.` : "isn't in the form this field takes.";
  }
  return "";
}

// A field's default (D-334): a plain value of its type, as the field stores it (money in cents), or a formula reading only
// today(), now() and me, such as "=today()" or "=me.id". The data gate fills it in when a new record's write leaves the
// field out, and a new record's form starts at it; a link, a file or a picture has none (no record or upload to name).
export const DEFAULT_TYPES = new Set(["text", "email", "phone", "choice", "number", "money", "date", "yesno", "person", "url", "longtext", "tags", "datetime", "address", "colour", "rating", "duration", "time"]);
const DEFAULT_SCOPE = { me: ME };

/** Why a formula can't be a field's default, or "": it reads something besides today(), now() and me, or a whole `me`. */
export function defaultFormulaProblem(source) {
  const { type, error } = checkFormula(DEFAULT_SCOPE, String(source));
  if (error) return `a default formula reads only today(), now() and me (${error}).`;
  return String(type).startsWith("$") ? "a default formula gives one value, such as me.id." : "";
}

/**
 * A field's default as a new record takes it: its plain value, or its formula worked out (in the home's time zone, for
 * `me`, { id, name }, the person adding the record, empty for anyone else); undefined for a field without one, or a
 * formula that can't be worked out.
 */
export function defaultOf(field, me) {
  const value = field?.options?.default;
  if (value === undefined || value === null) return undefined;
  if (!isFormula(value)) return value;
  try {
    return jsonValue(evaluateFormula(DEFAULT_SCOPE, value, { me: { id: String(me?.id ?? ""), name: String(me?.name ?? "") } }));
  } catch {
    return undefined;
  }
}

/** The value a unique field compares: text without case. */
export const uniqueKey = (field, value) => (CASELESS_TYPES.has(field.type) ? String(value).toLowerCase() : value);

/** Whether a pattern looks ahead or behind ("(?=", "(?!", "(?<=", "(?<!"), outside brackets and escapes. */
function looksAround(text) {
  let inClass = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\\") index += 1;
    else if (inClass) inClass = char !== "]";
    else if (char === "[") inClass = true;
    else if (char === "(" && /^\?<?[=!]/u.test(text.slice(index + 1))) return true;
  }
  return false;
}

/**
 * Why a pattern can't be a field's, or "": too long, not a regular expression both a browser and the server's engine
 * run (RE2 has no look-around), or one that can take very long in a browser on a long value (a back-reference, or a
 * repeat of a group that itself repeats or has alternatives, such as "(a+)+").
 */
export function patternProblem(source) {
  const text = String(source ?? "");
  if (!text || text.length > PATTERN_MAX) return `a pattern is 1 to ${PATTERN_MAX} characters.`;
  const problemOf = (compile) => {
    try {
      compile(text);
      return "";
    } catch (error) {
      return `that isn't a pattern: ${error.message}.`;
    }
  };
  const unreadable = problemOf((pattern) => new RegExp(anchored(pattern), "u"));
  if (unreadable) return unreadable;
  if (/\\[1-9]|\\k</u.test(text)) return "a pattern can't refer back to what it matched.";
  if (looksAround(text)) return "a pattern can't look ahead or behind.";
  const unrunnable = problemOf(patternOf);
  if (unrunnable) return unrunnable;
  // Each group's text, and whether a repeat follows it.
  const starts = [];
  let inClass = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\\") {
      index += 1;
      continue;
    }
    if (inClass) {
      if (char === "]") inClass = false;
      continue;
    }
    if (char === "[") {
      inClass = true;
    } else if (char === "(") {
      starts.push(index);
    } else if (char === ")") {
      const inner = text.slice(starts.pop() + 1, index).replace(/\\./gu, "").replace(/\[[^\]]*\]/gu, "");
      // An optional group ("?") runs at most once, so only a repeat of one can take long.
      if (/^[*+{]/u.test(text.slice(index + 1)) && /[*+{|]/u.test(inner)) {
        return "a repeated group can't itself repeat or have alternatives (it can take very long to check): write it without the outer repeat.";
      }
    }
  }
  return "";
}
