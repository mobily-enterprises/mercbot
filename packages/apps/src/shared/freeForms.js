import { isFormHeading, isObject } from "./definitions.js";
import { LIMITED_TYPES, PATTERN_TYPES, patternProblem } from "./fieldChecks.js";

// A form of its own fields (D-334): `fields: [{ "key", "type", "label", … }]` and neither `record` nor `table`. It asks
// for values a record never keeps (a report's period, a question's answers) and hands them to its buttons' steps and its
// onSubmit as `form.<key>` and `form.values`; it saves nothing itself. Its fields are drawn and checked as a table's
// fields of those types are, from the table this module makes of them (`freeFormTable`), each field's id its key.

/** The types a form of its own fields holds: what is typed, never a link, a file, a picture or a worked-out value. */
export const FREE_FIELD_TYPES = Object.freeze(["text", "longtext", "email", "phone", "url", "choice", "tags", "number", "money", "date", "datetime", "yesno"]);
// What an entry of such a form may say: the field itself, and the form's own settings of a table's field.
const FREE_SETTINGS = new Set(["key", "type", "label", "required", "showIf", "hint", "suffix", "private", "choices", "min", "max", "pattern", "patternMessage"]);
const KEY = /^[a-z][a-z0-9_]{0,63}$/u;
// The field's own rules, kept where a table's field keeps them (`options`).
const OPTIONS = ["choices", "min", "max", "pattern", "patternMessage"];

/** Whether a part is a form of its own fields: a form naming neither a record nor a table, its fields entries with a key. */
export const isFreeForm = (node) => node?.type === "form" && !node.record && !node.table &&
  Array.isArray(node.fields) && node.fields.some((entry) => isObject(entry) && Object.hasOwn(entry, "key"));

/**
 * A form of its own fields as a table: `{ key: null, label, fields }`, each field `{ id: key, key, type, label, options }`
 * (its choices, min, max and pattern), so its values are typed, shown and checked as a table's field's are.
 */
export function freeFormTable(node) {
  const fields = (node.fields || []).filter((entry) => isObject(entry) && !isFormHeading(entry) && typeof entry.key === "string").map((entry) => ({
    id: entry.key,
    key: entry.key,
    type: entry.type,
    label: typeof entry.label === "string" && entry.label ? entry.label : entry.key,
    options: Object.fromEntries(OPTIONS.filter((name) => entry[name] !== undefined).map((name) => [name, entry[name]]))
  }));
  return { id: null, key: null, label: "this form", free: true, fields };
}

/** A form of its own fields' entries as a table's form names them (`{ field, … }`), its headings as they are. */
export const freeFormEntries = (node) => (node.fields || [])
  .map((entry) => (isObject(entry) && !isFormHeading(entry) ? { ...entry, field: entry.key } : entry));

/** Whether steps send what a form holds (`form.values`, a field of `form`): those wait for a form that's right. */
export const readsForm = (steps) => /\bform\.[A-Za-z_]/u.test(JSON.stringify(steps ?? []));

/**
 * The save check of a form of its own fields' entries at `path`: each a unique key, one of FREE_FIELD_TYPES, a label,
 * and only the rules its type has; `required` true or a formula. Formulas and words are the form's check's (check.js).
 */
export function checkFreeFields(path, fields, report) {
  const seen = new Set();
  fields.forEach((entry, index) => {
    const at = `${path}[${index}]`;
    if (!isObject(entry) || isFormHeading(entry)) return;
    if (typeof entry.key !== "string" || !KEY.test(entry.key)) return report(`${at}.key`, "is the field's name: a letter, then a–z, 0–9 and _ (up to 64).");
    if (seen.has(entry.key)) report(`${at}.key`, `${entry.key} appears twice: each field of the form has a name of its own.`);
    seen.add(entry.key);
    for (const name of Object.keys(entry).filter((setting) => !FREE_SETTINGS.has(setting))) {
      report(`${at}.${name}`, `a field of the form's own has only ${[...FREE_SETTINGS].join(", ")}.`);
    }
    if (!FREE_FIELD_TYPES.includes(entry.type)) {
      return report(`${at}.type`, `is one of ${FREE_FIELD_TYPES.join(", ")}: a form of its own fields holds what is typed, never a link, a file or a picture.`);
    }
    if (typeof entry.label !== "string" || !entry.label.trim()) report(`${at}.label`, "is the field's name as the form shows it: plain words.");
    if (entry.required !== undefined && typeof entry.required !== "boolean" && !String(entry.required).startsWith("=")) report(`${at}.required`, "is true, or a formula of the form saying when it must be filled in.");
    const choosing = ["choice", "tags"].includes(entry.type);
    if (choosing && !(Array.isArray(entry.choices) && entry.choices.length && entry.choices.every((choice) => typeof choice === "string" && choice))) {
      report(`${at}.choices`, `a ${entry.type} field lists its choices: ["First", "Second"].`);
    }
    if (!choosing && entry.choices !== undefined) report(`${at}.choices`, "only a choice or tags field has choices.");
    for (const name of ["min", "max"]) {
      if (entry[name] === undefined) continue;
      if (!LIMITED_TYPES.has(entry.type)) report(`${at}.${name}`, `only number, money and date fields have a ${name}.`);
      else if (entry.type === "date" ? !/^\d{4}-\d{2}-\d{2}$/u.test(String(entry[name])) : !Number.isFinite(entry[name])) report(`${at}.${name}`, `is a ${entry.type === "date" ? "date like 2026-10-28" : "number"}.`);
    }
    if (entry.pattern !== undefined && (!PATTERN_TYPES.has(entry.type) || typeof entry.pattern !== "string")) {
      report(`${at}.pattern`, "is a text or phone field's pattern, the whole value matching it.");
    } else if (entry.pattern !== undefined) {
      // The rule a table field's pattern meets (fieldChecks.js): none that can backtrack, or that the server can't run.
      const problem = patternProblem(entry.pattern);
      if (problem) report(`${at}.pattern`, problem);
    }
    if (entry.patternMessage !== undefined && entry.pattern === undefined) report(`${at}.patternMessage`, "says what the pattern wants: give the pattern too.");
  });
}
