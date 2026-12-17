import { isObject } from "../shared/definitions.js";
import { escaped, multipleSelectBinds, splitPattern } from "../shared/screenState.js";

// A multiple select keeps a list (D-283, amended 2026-12-16). An app saved before kept what's ticked as text joined by
// commas and read it with `state.x.split(",")`; this rewrites such a screen value: declared a list, `state.x.split(",")`
// read as `state.x`, `state.x == ""` (nothing ticked) as `size(state.x) == 0` and `state.x != ""` as
// `size(state.x) > 0`, and the app's own tests' text for it split at its commas, as the screen did. Exact and
// conservative: only a value a multiple select of that screen keeps, and only when every other mention of it is one of
// those, so nothing reads a list as text after; any other is left as it was, and counted. Run again, it changes nothing.

const EMPTY = `(?:""|'')(?!["'])`;
const rewrites = (name) => {
  const value = `state\\.${escaped(name)}(?![\\w.])`;
  return [
    [splitPattern(name), `state.${name}`],
    [new RegExp(`\\b${value}\\s*==\\s*${EMPTY}`, "gu"), `size(state.${name}) == 0`],
    [new RegExp(`${EMPTY}\\s*==\\s*\\b${value}`, "gu"), `size(state.${name}) == 0`],
    [new RegExp(`\\b${value}\\s*!=\\s*${EMPTY}`, "gu"), `size(state.${name}) > 0`],
    [new RegExp(`${EMPTY}\\s*!=\\s*\\b${value}`, "gu"), `size(state.${name}) > 0`]
  ];
};

/** Every text in `value` (a screen less its declared values), changed by `change`, in a copy. */
function mapTexts(value, change) {
  if (typeof value === "string") return change(value);
  if (Array.isArray(value)) return value.map((item) => mapTexts(item, change));
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapTexts(item, change)]));
}

/** Every text in `value`. */
const textsOf = (value) => (typeof value === "string" ? [value] : Array.isArray(value) ? value.flatMap(textsOf) : isObject(value) ? Object.values(value).flatMap(textsOf) : []);

/** Whether a part of the screen other than a multiple select binds `name`, or a step sets it: text written into a list. */
function writtenElsewhere(screen, name) {
  let found = false;
  const walk = (value) => {
    if (found || !value || typeof value !== "object") return;
    if (Array.isArray(value)) return value.forEach(walk);
    if (value.bind === `state.${name}` && !(value.type === "select" && value.multiple === true)) found = true;
    if (isObject(value.set) && value.set.state === name) found = true;
    Object.values(value).forEach(walk);
  };
  walk(screen);
  return found;
}

/** A screen's value `name` rewritten as a list, or null when it can't be without changing what the screen does. */
function asList(screen, name) {
  const { state: _state, ...rest } = screen;
  const mentions = new RegExp(`\\bstate\\.${escaped(name)}(?![\\w])`, "gu");
  const count = (texts) => texts.reduce((sum, text) => sum + (text.match(mentions) || []).length, 0);
  const rewritten = mapTexts(rest, (text) => rewrites(name).reduce((out, [pattern, to]) => out.replace(pattern, to), text));
  // What's left reading the value: the selects' binds, `size(state.x)` and `in state.x`, each a list's own.
  const texts = textsOf(rewritten);
  const binds = texts.filter((text) => text === `state.${name}`).length;
  const others = count(texts.map((text) => text.replace(new RegExp(`(?:size\\(\\s*|\\bin\\s+)state\\.${escaped(name)}(?![\\w.])`, "gu"), "")));
  if (others !== binds || writtenElsewhere(rest, name)) return null;
  return rewritten;
}

/**
 * An app's definition with each multiple select's text screen value rewritten as a list: `changed` how many were,
 * `left` how many couldn't be (read some other way) and are as they were.
 */
export function listSelects(definition) {
  if (!isObject(definition?.screens)) return { definition, changed: 0, left: 0 };
  let changed = 0;
  let left = 0;
  const screens = {};
  const lists = new Set();
  for (const [key, original] of Object.entries(definition.screens)) {
    let screen = original;
    for (const name of isObject(screen) ? multipleSelectBinds(screen) : []) {
      const def = screen.state?.[name];
      if (!isObject(def) || def.type !== "string") continue; // a list already, or not declared: nothing to rewrite
      const rewritten = asList(screen, name);
      if (!rewritten) {
        left += 1;
        continue;
      }
      const start = String(def.default ?? "");
      screen = { ...rewritten, state: { ...screen.state, [name]: { ...def, type: "list", default: start ? start.split(",") : [] } } };
      lists.add(name);
      changed += 1;
    }
    screens[key] = screen;
  }
  if (!changed) return { definition, changed, left };
  // The app's own tests (D-175) set the value as the screen kept it: text, now its list.
  const tests = Array.isArray(definition.tests)
    ? definition.tests.map((test) => (!Array.isArray(test?.steps) ? test : {
      ...test,
      steps: test.steps.map((step) => (!isObject(step?.state) ? step : {
        ...step,
        state: Object.fromEntries(Object.entries(step.state).map(([name, value]) => [name, lists.has(name) && typeof value === "string" ? (value ? value.split(",") : []) : value]))
      }))
    }))
    : definition.tests;
  return { definition: { ...definition, screens, ...(tests === undefined ? {} : { tests }) }, changed, left };
}
