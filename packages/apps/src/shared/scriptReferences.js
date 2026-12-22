// Where an app's definition names a script (D-330, amended 2026-12-22): a screen's query or a button's runScript
// (`script`), and a function's calls in formulas ("=percent(40)"). script_rename moves them; script_list marks a script
// a draft names nowhere as unused.

/** A call of function `key` in a formula: the key itself, not a longer word or something's property, then "(". */
const callOf = (key) => new RegExp(`(?<![\\w.])${key}\\(`, "u");

/**
 * Whether `value` (a definition, by names) names script `key`: a `script` naming it, or, for a function (`calls`), a
 * formula calling it.
 * @param {unknown} value
 * @param {string} key
 * @param {boolean} calls
 */
export function usesScript(value, key, calls) {
  if (Array.isArray(value)) return value.some((entry) => usesScript(entry, key, calls));
  if (value && typeof value === "object") return Object.entries(value).some(([name, entry]) => (name === "script" && entry === key) || usesScript(entry, key, calls));
  return calls && typeof value === "string" && value.startsWith("=") && callOf(key).test(value);
}

/**
 * `value` (a definition, by names) with script `from` named `to`: every `script` naming it, and, for a function
 * (`calls`), its calls in formulas.
 * @param {unknown} value
 * @param {string} from
 * @param {string} to
 * @param {boolean} calls
 */
export function renamedScript(value, from, to, calls) {
  if (Array.isArray(value)) return value.map((entry) => renamedScript(entry, from, to, calls));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, key === "script" && entry === from ? to : renamedScript(entry, from, to, calls)]));
  }
  if (calls && typeof value === "string" && value.startsWith("=")) return value.replace(new RegExp(callOf(from).source, "gu"), `${to}(`);
  return value;
}
