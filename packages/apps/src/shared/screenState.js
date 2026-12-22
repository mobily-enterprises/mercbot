// A screen's own values (its `state`, D-35): text, a number, yes or no, or a list of texts, what a multiple select keeps
// ticked (D-283, amended 2026-12-16): ["Cats", "Dogs"], an empty list for nothing ticked; or a date, what a date box
// keeps (D-334, screenInputs.js): "YYYY-MM-DD" text, as a date field's, "" for none, and text to formulas. The browser, the server's
// runtime and a Builder's try all read a declared value's type, its start and what it may hold from here.

/** Each type a screen value is declared with, as formulas see it. */
export const STATE_TYPES = Object.freeze({ string: "string", double: "double", bool: "bool", list: "list<string>", date: "string" });

/** Whether `value` is a date as a date screen value holds one: a real day written "YYYY-MM-DD" ("2026-02-30" isn't). */
export function isStateDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

/** A declared screen value's type as formulas see it; an unknown one is text. */
export const stateType = (def) => STATE_TYPES[def?.type] ?? "string";

/** Whether `value` is one a screen value of `def`'s type holds: a list holds texts only, a date a date or "". */
export function stateHolds(def, value) {
  const type = stateType(def);
  if (def?.type === "date") return value === "" || isStateDate(value);
  if (type === "double") return typeof value === "number" && Number.isFinite(value);
  if (type === "bool") return typeof value === "boolean";
  if (type === "list<string>") return Array.isArray(value) && value.every((item) => typeof item === "string");
  return typeof value === "string";
}

/** What a screen value starts with: its default, else "", 0, false or an empty list; a list a fresh copy each time. */
export function stateStart(def) {
  const type = stateType(def);
  if (type === "list<string>") return Array.isArray(def?.default) ? def.default.map(String) : [];
  return def?.default ?? (type === "double" ? 0 : type === "bool" ? false : "");
}

/** Whether two screen values are the same, a list by its items. */
export const sameState = (one, other) =>
  (Array.isArray(one) || Array.isArray(other) ? JSON.stringify(one) === JSON.stringify(other) : one === other);

/** A value shown as words: a list's items joined by ", " ("Cats, Dogs"), anything else as it is. */
export const wordsOf = (value) => (Array.isArray(value) ? value.join(", ") : value);

/** The screen values a screen's multiple selects keep what's ticked in, by name, from every part, dialogs' included. */
export function multipleSelectBinds(screen) {
  const names = new Set();
  const walk = (value) => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!value || typeof value !== "object") return;
    if (value.type === "select" && value.multiple === true) {
      const [scope, name] = String(value.bind || "").split(".");
      if (scope === "state" && name) names.add(name);
    }
    for (const [key, item] of Object.entries(value)) if (key !== "state" && key !== "data") walk(item);
  };
  walk(screen);
  return names;
}

/** A screen value's name as a regular expression matches it, written out. */
export const escaped = (name) => name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
/** `state.<name>.split(",")` in a formula, as apps wrote a multiple select's value before it kept a list. */
export const splitPattern = (name) => new RegExp(`\\bstate\\.${escaped(name)}\\s*\\.\\s*split\\(\\s*(?:","|',')\\s*\\)`, "gu");

/**
 * The first of `names` (multiple selects' screen values) a formula splits at commas, as { name, field }: `field` is
 * what the formula looks for in it ("topic" in `topic in state.topics.split(",")`), else "<field>"; null for none.
 */
export function splitMultiple(source, names) {
  for (const name of names) {
    if (!splitPattern(name).test(String(source))) continue;
    const field = new RegExp(`([A-Za-z_][\\w.]*)\\s+in\\s+state\\.${escaped(name)}\\s*\\.\\s*split`, "u").exec(String(source))?.[1];
    return { name, field: field ?? "<field>" };
  }
  return null;
}
