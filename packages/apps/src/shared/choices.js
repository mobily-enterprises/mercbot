import { DATA_REFERENCE, isObject } from "./definitions.js";
import { ICON_REFUSAL } from "./appIcons.js";

// A screen's main task comes first (D-283; the owner, 7 Dec 2026, on a Builder's "Vet Nursing Practice" whose 23 topic
// chips pushed the question and its answers a whole phone screen down): choosing among more than a few things is a
// select, one line that opens a menu of them (several ticked with "multiple", kept as a list), never a wall of chips or buttons above
// the screen's main content. The save check refuses chips that can offer more than MOST_CHOICES (a choice field's
// totals here; any other rows when the Builder's save loads them, builderTools.js) and more buttons than that setting
// one screen value, each refusal naming the select to write instead.

/** The most choices chips or buttons offer side by side; more is a select. */
export const MOST_CHOICES = 6;

const SELECT_HINT = '("multiple" ticks several; nothing ticked means all), above the screen\'s main content.';

/**
 * Why chips offering `count` choices are refused: `source` says where the count comes from ('"area" has' or "on the
 * draft's data they offer"), `rows` and `option` are the chips' own, written into the select to use instead.
 */
export const tooManyChips = ({ count, source, rows, option }) =>
  `chips are for ${MOST_CHOICES} choices at most; ${source} ${count}, a wall that pushes the screen's main content below a phone's first screen. ` +
  `Use a select, one line opening a menu of them: { "type": "select", "label": "<what it picks>", "bind": "state.<a list screen value>", "rows": "${rows}", "option": "${option}", "multiple": true } ${SELECT_HINT}`;

/** Each chips part of a screen's content, as [its place ("content[0].content[2]"), the part]. */
export function chipsIn(content, path = "content") {
  return (Array.isArray(content) ? content : []).flatMap((node, index) => {
    const at = `${path}[${index}]`;
    if (!isObject(node)) return [];
    return [
      ...(node.type === "chips" ? [[at, node]] : []),
      ...chipsIn(node.content, `${at}.content`),
      ...(Array.isArray(node.tabs) ? node.tabs.flatMap((tab, tabIndex) => chipsIn(tab?.content, `${at}.tabs[${tabIndex}].content`)) : [])
    ];
  });
}

/** The chips' row count the save check knows before any data: a totals query's groups of a choice field, or null. */
export function knownChipCount(node, screenData, tableNamed) {
  const query = screenData[DATA_REFERENCE.exec(String(node?.rows || ""))?.[1]];
  if (!isObject(query) || typeof query.groupBy !== "string" || query.by || query.every) return null;
  const field = tableNamed(query.from)?.fields.find((entry) => !entry.obsolete && entry.key === query.groupBy);
  return field?.type === "choice" && Array.isArray(field.options?.choices) ? { field: field.key, count: field.options.choices.length } : null;
}

/** Each step's screen value a list of steps sets, an `if`'s branches included. */
function statesSet(steps, into = new Set()) {
  for (const step of Array.isArray(steps) ? steps : []) {
    if (typeof step?.set?.state === "string") into.add(step.set.state);
    if (isObject(step?.if)) {
      statesSet(step.if.then, into);
      statesSet(step.if.else, into);
    }
  }
  return into;
}

/**
 * A screen's buttons that set the same screen value, more than MOST_CHOICES of them: a choice among many drawn as a wall
 * of buttons. Reported at the first button past the most, once a value; a dialog's buttons are its own.
 */
export function checkButtonWalls(base, content, report) {
  const setters = new Map();
  const walk = (path, nodes) => (Array.isArray(nodes) ? nodes : []).forEach((node, index) => {
    const at = `${path}[${index}]`;
    if (!isObject(node) || node.type === "dialog") return;
    if (node.type === "button") {
      for (const state of statesSet(node.do)) setters.set(state, [...(setters.get(state) || []), at]);
    }
    walk(`${at}.content`, node.content);
    (Array.isArray(node.tabs) ? node.tabs : []).forEach((tab, tabIndex) => walk(`${at}.tabs[${tabIndex}].content`, tab?.content));
  });
  walk(`${base}.content`, content);
  for (const [state, places] of setters) {
    if (places.length <= MOST_CHOICES) continue;
    report(
      places[MOST_CHOICES],
      `${places.length} buttons set state.${state}, one choice among many: a wall of buttons that pushes the screen's main content below a phone's first screen. ` +
        `Use a select, one line opening a menu of them: { "type": "select", "label": "<what it picks>", "bind": "state.${state}", "rows": "=data.<a list of the choices>", "option": "=row.name" }, above the screen's main content.`
    );
  }
}

/**
 * The save check of a select (D-283): its name, the screen value it keeps what's picked in (a text one; a list one with
 * `multiple`, D-283 amended 2026-12-16), each choice's words and value as formulas of its row.
 */
export function checkSelect(path, node, { report, formula, rowVariables, screenState }) {
  if (typeof node.label !== "string" || !/^[^=\s].{0,39}$/su.test(node.label)) report(`${path}.label`, 'is the menu\'s name in one to three words, such as "Topics".');
  const [scope, name] = String(node.bind || "").split(".");
  const several = node.multiple === true;
  if (scope !== "state" || !Object.hasOwn(screenState, name) || screenState[name]?.type !== (several ? "list" : "string")) {
    report(
      `${path}.bind`,
      several
        ? 'must be state.<name> of a declared list screen value ("type": "list", "default": []): what\'s ticked, a list of their values.'
        : "must be state.<name> of a declared text screen value: what's picked."
    );
  }
  if (typeof node.option !== "string" || !node.option.trim()) report(`${path}.option`, 'is each choice\'s words: a formula of the row such as "=row.name".');
  else formula(`${path}.option`, node.option, rowVariables);
  if (node.value !== undefined) {
    if (typeof node.value !== "string" || !node.value.startsWith("=")) report(`${path}.value`, 'is what a choice puts in the screen value: a formula of the row such as "=row.id" (its id when left out; a totals query\'s key).');
    else formula(`${path}.value`, node.value, rowVariables);
  }
  if (node.multiple !== undefined && typeof node.multiple !== "boolean") report(`${path}.multiple`, "is true to tick several (kept as a list), or false for one.");
}

// Every control looks tappable (D-283; the Builder's live rebuild drew a topic picker as small grey text with no border
// and no ▾): the platform draws a control's Material 3 shape, and an app's style never takes it away by the part's class.
const CONTROL_WORDS = { button: "button", fab: "FAB", input: "text field", select: "select", chips: "chips", segmented: "segmented button" };

/**
 * The classes an app gives its controls (buttons, FABs, inputs, selects, chips, segmented buttons), each with the kind of control it
 * names, from every screen's parts, dialogs, tabs, forms' buttons and rows' actions included.
 */
export function controlClasses(definition) {
  const classes = new Map();
  const walk = (value) => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!isObject(value)) return;
    if (CONTROL_WORDS[value.type] && typeof value.class === "string") {
      for (const name of value.class.trim().split(/\s+/u)) if (!classes.has(name)) classes.set(name, CONTROL_WORDS[value.type]);
    }
    for (const key of ["content", "buttons", "rowActions", "tabs", "screens"]) if (value[key] !== undefined) walk(key === "screens" ? Object.values(value[key]) : value[key]);
  };
  walk(definition);
  return classes;
}

/** The fewest and most options a segmented button holds side by side (Material 3), and the longest an option's label is. */
const SEGMENTS = Object.freeze({ fewest: 2, most: 5, label: 12 });
const SEGMENT_KEYS = ["value", "label", "icon"];
const SEGMENT_LABEL = new RegExp(`^[^=\\s].{0,${SEGMENTS.label - 1}}$`, "su");

/** A segmented button's label: what its options choose, one to three plain words ("View"), which names its group. */
const SEGMENTED_LABEL = /^[^=\s]\S*(?: \S+){0,2}$/u;

/**
 * A segmented button (Material 3): one of two to five things chosen on a screen ("Week", "Month"), each option's `value`
 * kept in a text screen value (`bind`), which the screen's queries and parts read. That value starts at one of the
 * options (its `default`), so one is always chosen, and the group is named by its `label`, which a screen reader says.
 * One thing on or off is a switch, and more than five is chips or a select; a form's own choice is its radios
 * (AppForm.vue).
 */
export function checkSegmented(path, node, { report, screenState, icons }) {
  if (typeof node.label !== "string" || node.label.length > 40 || !SEGMENTED_LABEL.test(node.label)) {
    report(`${path}.label`, 'is what the options choose, in one to three words, such as "View": a screen reader names the group by it.');
  }
  const [scope, name] = String(node.bind || "").split(".");
  const kept = scope === "state" && Object.hasOwn(screenState || {}, name) ? screenState[name] : null;
  if (!kept || !["string", undefined].includes(kept?.type)) {
    report(`${path}.bind`, "must be state.<name> of a declared text screen value, which the chosen option's value goes into.");
  } else if (Array.isArray(node.options) && !node.options.some((option) => isObject(option) && option.value === kept.default)) {
    const first = node.options.find((option) => typeof option?.value === "string")?.value ?? "week";
    report(`${path}.bind`, `state.${name} starts with no option chosen: give it a "default" that is one of the options' values, such as "${first}".`);
  }
  const options = node.options;
  if (!Array.isArray(options) || options.length < SEGMENTS.fewest || options.length > SEGMENTS.most) {
    report(`${path}.options`, `is ${SEGMENTS.fewest} to ${SEGMENTS.most} options side by side, each { "value": "week", "label": "Week" }: one thing on or off is a switch, and more than five is chips or a select.`);
  }
  const seen = new Set();
  (Array.isArray(options) ? options : []).forEach((option, index) => {
    const at = `${path}.options[${index}]`;
    if (!isObject(option)) return report(at, 'is { "value": "week", "label": "Week" }, with an "icon" if it helps.');
    for (const key of Object.keys(option).filter((entry) => !SEGMENT_KEYS.includes(entry))) report(`${at}.${key}`, "an option has only value, label and icon.");
    if (typeof option.value !== "string" || !option.value || option.value.startsWith("=")) {
      report(`${at}.value`, 'is the words the screen value gets when this option is chosen, such as "month".');
    } else if (seen.has(option.value)) {
      report(`${at}.value`, `"${option.value}" is already another option's value: each option sets its own.`);
    }
    seen.add(option.value);
    if (typeof option.label !== "string" || !SEGMENT_LABEL.test(option.label)) {
      report(`${at}.label`, `is the option's name in a word or two, plain words of 1 to ${SEGMENTS.label} characters, so the buttons fit side by side on a phone.`);
    }
    if (option.icon !== undefined && !icons.includes(option.icon)) report(`${at}.icon`, ICON_REFUSAL);
  });
}
