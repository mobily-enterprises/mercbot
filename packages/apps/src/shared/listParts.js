import { DATA_REFERENCE, isObject } from "./definitions.js";
import { celSchema } from "./formulas.js";
import { COLOUR_NAMES } from "./theme/index.js";
import { checkSelect } from "./choices.js";

// Lists with headings, swipe and Undo, and quick add, for every app (D-165): the save check of a table's swipe and of
// a quick-add box (an input with `onEnter`), with the screen check's own report and step check (check.js).

/**
 * A row's left swipe, also a button on the row for a mouse or keyboard: `do` runs on the row, and Undo, for a few
 * seconds after, runs `undo` on the same row.
 */
export function checkSwipe(path, swipe, { report, checkSteps, rowVariables, icons }) {
  if (!isObject(swipe)) {
    report(path, 'is { "label": "Remove", "do": [steps], "undo": [steps] }: what a left swipe on a row does, and how Undo puts it back.');
    return;
  }
  for (const key of Object.keys(swipe)) if (!["label", "icon", "do", "undo"].includes(key)) report(`${path}.${key}`, "swipe has only label, icon, do and undo.");
  if (typeof swipe.label !== "string" || !PLAIN_WORDS.test(swipe.label)) {
    report(`${path}.label`, 'is the action\'s name in plain words, 1 to 40 characters, such as "Remove".');
  }
  if (swipe.icon !== undefined && !icons.includes(swipe.icon)) report(`${path}.icon`, `must be one of: ${icons.join(", ")}.`);
  if (!Array.isArray(swipe.do) || !swipe.do.length) report(`${path}.do`, "needs at least one step, run on the swiped row.");
  else checkSteps(`${path}.do`, swipe.do, rowVariables);
  checkSteps(`${path}.undo`, swipe.undo, rowVariables);
}

// A text field's words (Material 3, D-170 amended): its label names it, its helper text (`hint`, under it) says what to
// type or gives an example, and its suffix (after the value) is the unit. An example or a unit written into the label
// (", like …", a quoted example, "e.g.", a bracketed note other than "(optional)") goes in its hint or suffix instead.
const EXAMPLE_IN_LABEL = /["“”«»]|,\s*like\b|\blike\s+["“]|\be\.g\.|\bfor example\b|\((?!optional\))[^)]*\)/iu;
const PLAIN = (max) => new RegExp(`^[^=\\s][^]{0,${max - 1}}$`, "u");
const HINT = PLAIN(120);
const SUFFIX = PLAIN(12);
const LABEL_WORDS = 'a label names the field in a few words (Material 3): put an example in its "hint" and a unit in its "suffix", e.g. { "label": "Distance to the tills", "suffix": "m" }.';

/** The words of a form's field or an input: its label free of examples and units, and its hint and suffix plain words. */
export function checkFieldWords(path, item, report) {
  if (typeof item?.label === "string" && !item.label.startsWith("=") && EXAMPLE_IN_LABEL.test(item.label)) report(`${path}.label`, LABEL_WORDS);
  if (item?.hint !== undefined && !(typeof item.hint === "string" && HINT.test(item.hint))) {
    report(`${path}.hint`, "is the helper text under the field, an example or what to type: plain words, 1 to 120 characters.");
  }
  if (item?.suffix !== undefined && !(typeof item.suffix === "string" && SUFFIX.test(item.suffix))) {
    report(`${path}.suffix`, 'is the unit after the value ("m", "days", "kg"): plain words, 1 to 12 characters.');
  }
}

/** A form's field: its own name for the field (never a formula, at most 60 characters), its hint and its suffix. */
export function checkFormFieldWords(path, item, report) {
  if (item.label !== undefined && !/^[^=\s].{0,59}$/su.test(String(item.label))) report(`${path}.label`, "is the form's own name for the field: plain words, 1 to 60 characters.");
  checkFieldWords(path, item, report);
}

/**
 * An input: a box bound to a screen value (`bind`), or a quick-add box, whose Enter runs `onEnter` with what was typed
 * as input.value, then clears, bound or not; its `suggest` names a list whose records' titles are offered as the person
 * types, searched on the server as a list's search box is. A view's box only searches (its catalog refuses the rest).
 */
export function checkInput(path, node, { report, checkSteps, variables, onlyShows, screenData, screenState }) {
  if (node.bind !== undefined || onlyShows || node.onEnter === undefined) {
    const [scope, name] = String(node.bind || "").split(".");
    if (scope !== "state" || !(name in screenState)) report(`${path}.bind`, "must be state.<name> of a declared state value.");
  }
  // A search bar (Material 3) has no helper text or suffix; every other box may have both.
  const search = node.icon === "search" && node.onEnter === undefined;
  for (const key of ["hint", "suffix"]) {
    if (search && node[key] !== undefined) report(`${path}.${key}`, "a search bar has no helper text or suffix (Material 3): its label says what it finds.");
  }
  if (!search) checkFieldWords(path, node, report);
  if (onlyShows) return;
  if (node.onEnter !== undefined) {
    if (!Array.isArray(node.onEnter) || !JSON.stringify(node.onEnter).includes("input.value")) {
      report(`${path}.onEnter`, 'is the steps that add what was typed, using "=input.value", e.g. [{ "create": { "table": "items", "values": { "name": "=input.value" } } }].');
    }
    checkSteps(`${path}.onEnter`, node.onEnter, { ...variables, input: { value: "string" } });
  }
  if (node.suggest === undefined) return;
  const query = screenData[DATA_REFERENCE.exec(String(node.suggest))?.[1]];
  if (node.onEnter === undefined) {
    report(`${path}.suggest`, "suggests only in a quick-add box: give the input onEnter steps too.");
  } else if (!isObject(query) || !query.from || query.groupBy || query.script) {
    report(`${path}.suggest`, 'is "=data.<list>", a list query of this screen whose records\' titles are offered as the person types.');
  }
}

// A script's rows (D-166): the server can't read such a row again from a table, so whatever a browser sends of it is
// only ever handed to a script (which works through the person's access, as every script does) or shown; a step that
// would change "the row" itself, or make a record from it, is refused.
const SCRIPT_ROW_STEPS = new Set(["runScript", "go", "notify", "celebrate", "openDialog", "closeDialog", "set", "if"]);

/** The first kind of step in `steps` (an `if`'s branches included) a script's row can't take, or null. */
export function scriptRowRefusal(steps) {
  for (const step of Array.isArray(steps) ? steps : []) {
    const [kind] = Object.keys(step || {});
    const refused = kind === "if" ? scriptRowRefusal([...(step.if?.then || []), ...(step.if?.else || [])]) : SCRIPT_ROW_STEPS.has(kind) ? null : kind;
    if (refused) return refused;
  }
  return null;
}

/**
 * Why a step can't run on a script's row, or (`grouped`) a totals query's (D-198, the runtime's apps_script_row_step), in
 * the save check's words for the Builder (the server tells a person its own way).
 */
export const scriptRowMessage = (kind, { grouped = false } = {}) => (grouped
  ? `a totals query's row is a group worked out from its records, not a record this screen can change with "${kind}": hand its key to a script instead, as { "runScript": { "script": "<action>", "input": { "key": "=row.key" } } }.`
  : `a script's row isn't a record this screen can change with "${kind}": hand its fields to a script instead, as { "runScript": { "script": "<action>", "input": { "id": "=row.id" } } }.`);

/**
 * The save check of a script's or a totals query's (`grouped`) rows' steps: a table's tap, its row buttons' and its
 * swipe's; a list's or chips' (D-167).
 */
export function checkScriptRowSteps(path, node, report, { grouped = false } = {}) {
  const lists = node.type === "table"
    ? [
        ["onRowClick", node.onRowClick],
        ...(Array.isArray(node.rowActions) ? node.rowActions.map((action, index) => [`rowActions[${index}].do`, action?.do]) : []),
        ["swipe.do", node.swipe?.do],
        ["swipe.undo", node.swipe?.undo]
      ]
    : rowStepPlaces(node).map(([place, steps]) => [dottedPlace(place), steps]);
  for (const [at, steps] of lists) {
    const refused = scriptRowRefusal(steps);
    if (refused) report(`${path}.${at}`, scriptRowMessage(refused, { grouped }));
  }
}

// Material 3 lists, filter chips and a FAB, for every app (D-167). A list's item has one meaning for a tap: `onOpen`
// opens it (the whole item, with a chevron when it goes to a screen); a leading checkbox runs its own steps and never
// opens it; a trailing button or menu runs its own. Chips pick several things. Their steps run on the row, as a table's
// row steps do, and a script's rows (D-166) take only the steps that hand them on.

/** A list's row formulas, as key paths in the part: its lines, its headings, its avatar, its checkbox's state, its text. */
const LIST_FORMULAS = [
  ["title"], ["supporting"], ["overline"], ["groupBy"], ["leading", "avatar"], ["leading", "checkbox", "checked"], ["trailing", "text"], ["trailing", "chip", "value"], ["trailing", "chip", "tone"], ["colour"],
  ["trailing", "button", "showIf"], ["life", "used"], ["life", "days"], ["life", "label"]
];
const CHIP_FORMULAS = [["label"], ["selected"]];
// A select's choices (D-283): each one's words and what it puts in its screen value.
const SELECT_FORMULAS = [["option"], ["value"]];
const SHOWN_FORMULAS = [["title"], ["supporting"], ["overline"], ["image"], ["by"], ["text"], ["groupBy"]];
const formulaPaths = (node) =>
  (node?.type === "list" ? LIST_FORMULAS : node?.type === "chips" ? CHIP_FORMULAS : node?.type === "select" ? SELECT_FORMULAS : ["cards", "gallery", "feed"].includes(node?.type) ? SHOWN_FORMULAS : []);
const valueAt = (node, keys) => keys.reduce((value, key) => (isObject(value) ? value[key] : undefined), node);

/** A list's or chips' row formulas that are there: [their place ("leading.checkbox.checked"), the formula]. */
export function rowFormulas(node) {
  return formulaPaths(node).map((keys) => [keys.join("."), valueAt(node, keys)]).filter(([, value]) => value !== undefined);
}

/** Each of a list's or chips' row formulas replaced by `convert(formula, place)`, in place (a definition's own copy). */
export function mapRowFormulas(node, convert) {
  for (const keys of formulaPaths(node)) {
    const holder = valueAt(node, keys.slice(0, -1));
    const key = keys.at(-1);
    if (isObject(holder) && holder[key] !== undefined) holder[key] = convert(holder[key], keys.join("."));
  }
}

/**
 * Where a list's or chips' steps sit, each run on a row: [its path under the part, as the runtime names it
 * ("leading/checkbox/do", "trailing/menu/0/do"), the steps]. A table's are its own (onRowClick, rowActions, swipe).
 */
export function rowStepPlaces(node) {
  if (node?.type === "chips") return node.do === undefined ? [] : [["do", node.do]];
  if (["cards", "gallery", "feed"].includes(node?.type)) return node.onOpen === undefined ? [] : [["onOpen", node.onOpen]];
  if (node?.type !== "list") return [];
  const checkbox = isObject(node.leading) && isObject(node.leading.checkbox) ? node.leading.checkbox : {};
  const trailing = isObject(node.trailing) ? node.trailing : {};
  const swipe = isObject(node.swipe) ? node.swipe : {};
  return [
    ["onOpen", node.onOpen],
    ["leading/checkbox/do", checkbox.do],
    ["leading/checkbox/undo", checkbox.undo],
    ["trailing/button/do", isObject(trailing.button) ? trailing.button.do : undefined],
    ["trailing/button/undo", isObject(trailing.button) ? trailing.button.undo : undefined],
    ...(Array.isArray(trailing.menu) ? trailing.menu.map((item, index) => [`trailing/menu/${index}/do`, isObject(item) ? item.do : undefined]) : []),
    ["swipe/do", swipe.do],
    ["swipe/undo", swipe.undo]
  ].filter(([, steps]) => steps !== undefined);
}

/**
 * What unticks a list's checkbox, so its tick can be undone (D-173): its own `undo`; else, when ticking only sets the
 * field its `checked` reads to true on the row (and maybe says so), setting that field back to false; else null (a tick
 * that can't be taken back, such as one that runs a script without an undo). Works on a definition by names or by ids.
 * @param {any} checkbox a list's `leading.checkbox`
 */
export function checkboxUndo(checkbox) {
  if (!isObject(checkbox)) return null;
  if (Array.isArray(checkbox.undo) && checkbox.undo.length) return checkbox.undo;
  const field = /^=row\.([A-Za-z_]\w*)(?:\s*==\s*true)?$/u.exec(String(checkbox.checked ?? "").trim())?.[1];
  const changes = (Array.isArray(checkbox.do) ? checkbox.do : []).filter((step) => !(isObject(step) && Object.keys(step).length === 1 && "notify" in step));
  const update = changes.length === 1 && isObject(changes[0]) && Object.keys(changes[0]).length === 1 ? changes[0].update : null;
  if (!field || !isObject(update) || update.record !== "=row" || !isObject(update.set)) return null;
  const value = update.set[field];
  return value === true || value === "=true" ? [{ update: { record: "=row", set: { [field]: false } } }] : null;
}

/** A runtime place ("trailing/menu/0/do") as the save check names it ("trailing.menu[0].do"). */
export const dottedPlace = (place) => place.replace(/\/(\d+)/gu, "[$1]").replace(/\//gu, ".");

const PLAIN_WORDS = /^[^=\s].{0,39}$/su;
const LEADING = 'is one of { "icon": "check" }, { "avatar": "=row.photo" } or { "checkbox": { "checked": "=row.done", "do": [steps], "undo": [steps] } }.';
const TRAILING = 'is one of { "text": "=row.amount" }, { "chip": { "value": "=row.state", "tone": "=row.late ? \\"danger\\" : \\"neutral\\"" } }, { "button": { "label": "Remove", "icon": "close", "do": [steps] } } or { "menu": [{ "label": "Edit", "do": [steps] }] }.';
/** A chip's tones: the five that say a status, and the named colours (D-177, amended). */
export const CHIP_TONES = Object.freeze(["success", "neutral", "warning", "danger", "primary", ...COLOUR_NAMES]);
/** Why a checkbox may only lead (D-167): the two targets of an item, apart to the eye and the finger. */
export const CHECKBOX_LEADS =
  "a checkbox is the item's leading control, and the rest of the item opens it, so the two never overlap (Material 3): put it in leading.";

// A script that changes records (D-176): its code calls one of the sandbox's writers. The save check holds a button that runs
// one to an undo, since a tap that changes things can slip.
const WRITES = /\brecords\.(?:create(?:Many)?|update(?:Many)?|markObsolete(?:Many)?|restore|attach\w*)\b/u;

// The most rows a screen shows of one script's list.
const SCRIPT_ROWS_MAX = 1000;

/**
 * A screen data entry a script answers: its own run (`{ script, input }`), or a list picked from another entry's run
 * (`{ of, pick }`), so a screen showing several lists of one script runs it once.
 */
export const fromScript = (query) => isObject(query) && (query.script !== undefined || query.of !== undefined);

/**
 * What a script answered, as a screen query answers it: a list as its rows (at most SCRIPT_ROWS_MAX; [{ label, value }]
 * also read as totals' groups), anything else as one record.
 */
export function scriptAnswer(value) {
  if (Array.isArray(value)) {
    return {
      records: value
        .slice(0, SCRIPT_ROWS_MAX)
        .map((item) =>
          item && typeof item === "object" && "label" in item && "value" in item
            ? { ...item, key: item.label, count: Number(item.value) || 0, total: Number(item.value) || 0 }
            : item)
    };
  }
  return { record: value && typeof value === "object" ? value : { value } };
}

/**
 * A `{ of, pick }` entry's answer from what its script answered (`answered`, one object of named lists): the list
 * `pick` names, read as the script's own answer is; nothing there is an empty list.
 */
export const pickedAnswer = (answered, pick) =>
  scriptAnswer(isObject(answered) && answered[pick] !== undefined && answered[pick] !== null ? answered[pick] : []);

/** Whether a script's code changes records or makes a file. */
export const scriptWrites = (code) => WRITES.test(String(code ?? ""));

/** The scripts (of `scripts`, [{ key, writes }]) that `steps` run and that change records, by key; none when the scripts aren't known. */
export function scriptsThatWrite(steps, scripts) {
  if (!Array.isArray(scripts)) return [];
  const found = [];
  const walk = (list) => {
    for (const step of Array.isArray(list) ? list : []) {
      const name = step?.runScript?.script;
      if (name && scripts.some((script) => script.key === name && script.writes === true)) found.push(name);
      if (step?.if) [step.if.then, step.if.else].forEach(walk);
    }
  };
  walk(steps);
  return [...new Set(found)];
}

/** What the save check says of a button that changes records with a script and can't be taken back (D-176). */
export const undoWanted = (names) =>
  `runs ${names.length > 1 ? "scripts that write" : "a script that writes"} (${names.join(", ")}) but has no "undo": give it "undo" steps so a slip can be undone, such as { "undo": [{ "runScript": { "script": "<the script that puts it back>", "input": { "id": "=row.id" } } }] }.`;

/**
 * The save check of a list part (D-167), past what every part gets: `rowVariables` are the row's, `formula` and
 * `checkSteps` the screen check's own.
 */
export function checkList(path, node, { report, checkSteps, formula, rowVariables, icons, scripts = null }) {
  const line = (at, value) => {
    if (typeof value === "number") return;
    if (typeof value !== "string" || !value.trim()) report(at, 'is a line of each item: words, or a formula of the row such as "=row.name".');
    else formula(at, value, rowVariables);
  };
  const steps = (at, list, what) => {
    if (!Array.isArray(list) || !list.length) report(at, `needs at least one step, run on the item's row${what}.`);
    else checkSteps(at, list, rowVariables);
  };
  // An item's trailing button may be undone (`undo`, offered as the snackbar's Undo after it ran) and shown only on the
  // rows its `showIf` keeps (D-171); a menu's buttons are label, icon and do.
  const button = (at, value, { trailing = false } = {}) => {
    if (!isObject(value)) return report(at, 'is { "label": "Remove", "icon": "close", "do": [steps] }.');
    const keys = trailing ? ["label", "icon", "do", "undo", "showIf"] : ["label", "icon", "do"];
    for (const key of Object.keys(value)) {
      if (!keys.includes(key)) report(`${at}.${key}`, trailing ? "a button on an item has only label, icon, do, undo and showIf." : "a button in an item's menu has only label, icon and do.");
    }
    if (typeof value.label !== "string" || !PLAIN_WORDS.test(value.label)) report(`${at}.label`, 'is the action\'s name in plain words, 1 to 40 characters, such as "Remove".');
    if (value.icon !== undefined && !icons.includes(value.icon)) report(`${at}.icon`, `must be one of: ${icons.join(", ")}.`);
    steps(`${at}.do`, value.do, "");
    // A button that changes records by a script is a tap that may slip: it has its undo (D-176).
    const writing = trailing && value.undo === undefined ? scriptsThatWrite(value.do, scripts) : [];
    if (writing.length) report(`${at}.undo`, undoWanted(writing));
    if (trailing && value.undo !== undefined) steps(`${at}.undo`, value.undo, ", undoing it");
    if (trailing && value.showIf !== undefined) {
      if (typeof value.showIf !== "string" || !value.showIf.startsWith("=")) report(`${at}.showIf`, 'is a formula of the row saying whether the button shows on it, such as "=!row.open".');
      else formula(`${at}.showIf`, value.showIf, rowVariables, "bool");
    }
  };
  if (node.title === undefined) report(`${path}.title`, 'is each item\'s first line: words, or a formula of the row such as "=row.name".');
  for (const key of ["title", "supporting", "overline"]) if (node[key] !== undefined) line(`${path}.${key}`, node[key]);
  if (node.groupBy !== undefined) {
    if (typeof node.groupBy !== "string" || !node.groupBy.startsWith("=")) report(`${path}.groupBy`, 'is a formula of the row giving its heading, such as "=row.aisle".');
    else formula(`${path}.groupBy`, node.groupBy, rowVariables);
  }
  if (node.leading !== undefined) {
    const [kind, ...more] = isObject(node.leading) ? Object.keys(node.leading) : [];
    const value = kind && node.leading[kind];
    if (more.length || !["icon", "avatar", "checkbox"].includes(kind)) {
      report(`${path}.leading`, LEADING);
    } else if (kind === "icon") {
      if (!icons.includes(value)) report(`${path}.leading.icon`, `must be one of: ${icons.join(", ")}.`);
    } else if (kind === "avatar") {
      if (typeof value !== "string" || !value.startsWith("=")) report(`${path}.leading.avatar`, 'is a formula of the row giving its picture, or the name its first letter is drawn from, such as "=row.photo".');
      else formula(`${path}.leading.avatar`, value, rowVariables);
    } else if (!isObject(value)) {
      report(`${path}.leading.checkbox`, 'is { "checked": "=row.done", "do": [steps], "undo": [steps] }: do ticks it, undo (if given) unticks it.');
    } else {
      for (const key of Object.keys(value)) if (!["checked", "do", "undo"].includes(key)) report(`${path}.leading.checkbox.${key}`, "a checkbox has only checked, do and undo.");
      if (typeof value.checked !== "string" || !value.checked.startsWith("=")) report(`${path}.leading.checkbox.checked`, 'is a formula of the row saying whether it\'s ticked, such as "=row.done".');
      else formula(`${path}.leading.checkbox.checked`, value.checked, rowVariables, "bool");
      steps(`${path}.leading.checkbox.do`, value.do, ", ticking it");
      if (value.undo !== undefined) steps(`${path}.leading.checkbox.undo`, value.undo, ", unticking it");
    }
  }
  if (node.trailing !== undefined) {
    const [kind, ...more] = isObject(node.trailing) ? Object.keys(node.trailing) : [];
    if (kind === "checkbox" && !more.length) {
      report(`${path}.trailing.checkbox`, CHECKBOX_LEADS);
    } else if (more.length || !["text", "chip", "button", "menu"].includes(kind)) {
      report(`${path}.trailing`, TRAILING);
    } else if (kind === "text") {
      line(`${path}.trailing.text`, node.trailing.text);
    } else if (kind === "chip") {
      checkRowChip(`${path}.trailing.chip`, node.trailing.chip, { report, line, formula, rowVariables });
    } else if (kind === "button") {
      button(`${path}.trailing.button`, node.trailing.button, { trailing: true });
    } else if (!Array.isArray(node.trailing.menu) || !node.trailing.menu.length || node.trailing.menu.length > 8) {
      report(`${path}.trailing.menu`, "is a list of 1 to 8 buttons, each { \"label\", \"icon\"?, \"do\" }.");
    } else {
      node.trailing.menu.forEach((item, index) => button(`${path}.trailing.menu[${index}]`, item));
    }
  }
  if (node.life !== undefined) checkLife(`${path}.life`, node, { report, formula, rowVariables });
  // The record's own colour for its avatar (D-177, amended): a named colour, or a formula of the row giving one.
  if (node.colour !== undefined) {
    if (typeof node.colour === "string" && node.colour.startsWith("=")) formula(`${path}.colour`, node.colour, rowVariables, "string");
    else if (!COLOUR_NAMES.includes(node.colour)) report(`${path}.colour`, `is the avatar's colour: one of ${COLOUR_NAMES.join(", ")}, or a formula of the row giving one, such as "=row.colour".`);
  }
  if (node.onOpen !== undefined) steps(`${path}.onOpen`, node.onOpen, ", opening it");
  if (node.empty !== undefined) checkEmpty(`${path}.empty`, node.empty, report);
  if (node.swipe !== undefined) checkSwipe(`${path}.swipe`, node.swipe, { report, checkSteps, rowVariables, icons });
}

/** A row's status chip (D-177, amended): its words, and a tone (one of the chip's, or a formula of the row giving one). */
function checkRowChip(path, chip, { report, line, formula, rowVariables }) {
  if (!isObject(chip) || chip.value === undefined || Object.keys(chip).some((key) => !["value", "tone"].includes(key))) {
    report(path, TRAILING);
    return;
  }
  line(`${path}.value`, chip.value);
  const toneFormula = typeof chip.tone === "string" && chip.tone.startsWith("=");
  if (toneFormula) formula(`${path}.tone`, chip.tone, rowVariables, "string");
  else if (chip.tone !== undefined && !CHIP_TONES.includes(chip.tone)) report(`${path}.tone`, `is one of ${CHIP_TONES.join(", ")}, or a formula of the row giving one.`);
}

/**
 * A list item's life indicator (D-171, amended): `used`, a formula of the row from 0 (fresh) to 1 (all of it; empty is
 * no clock: drawn neutral), which its arc shows; `days`, the whole days it has left (0 its last day, below 0 past it),
 * which its colour follows, as its words do, so equal words are equal colours (without days the share used picks it);
 * and `label`, its words, always shown so colour is never the only cue. It takes the leading slot; its colours are the
 * platform's, from the app's scheme.
 */
function checkLife(path, node, { report, formula, rowVariables }) {
  const life = node.life;
  if (!isObject(life)) return report(path, 'is { "used": "=row.used", "days": "=row.left", "label": "=row.life" }: the share of its life the item has used (0 to 1), its days left, and its words.');
  if (node.leading !== undefined) report(path, "a life indicator is the item's leading part: leave leading out.");
  if (typeof life.used !== "string" || !life.used.startsWith("=")) {
    report(`${path}.used`, 'is a formula of the row giving the share of its life used, from 0 (fresh) to 1 (all of it), which its arc shows, such as "=row.used".');
  } else {
    formula(`${path}.used`, life.used, rowVariables, "a number");
  }
  if (life.days !== undefined) {
    if (typeof life.days !== "string" || !life.days.startsWith("=")) {
      report(`${path}.days`, 'is a formula of the row giving the whole days it has left, 0 on its last day and below 0 once past it, such as "=row.left": its colour follows them, as its words do.');
    } else {
      formula(`${path}.days`, life.days, rowVariables, "a number");
    }
  }
  if (typeof life.label !== "string" || !life.label.trim()) {
    report(`${path}.label`, 'is the words beside the indicator, always shown so colour is never the only cue: a formula of the row such as "=row.life", or words.');
  } else {
    formula(`${path}.label`, life.label, rowVariables);
  }
  for (const key of Object.keys(life)) {
    if (!["used", "days", "label"].includes(key)) report(`${path}.${key}`, "a life indicator has only used, days and label: its colours are the platform's, from its days left.");
  }
}

/**
 * The save check of a list or chips part (D-167), with the screen check's own helpers: its rows are a list query's (the
 * row's fields its table's) or a script's (D-166: then only the steps that hand them on).
 */
export function checkRowPart(path, node, parts) {
  if (SHOWN_RECORDS.has(node.type)) return checkShownRecords(path, node, parts);
  const { report, checkSteps, formula, records, screenData, rowTables, variables, onlyShows, icons, scripts = null } = parts;
  const screenState = parts.screenState ?? {};
  const table = records(node.rows, "list", `${path}.rows`);
  const query = screenData[DATA_REFERENCE.exec(String(node.rows || ""))?.[1]];
  const scriptRows = fromScript(query);
  // A totals query's rows are its groups ({ key, count, total }, D-191's chips), not its table's records: as a script's,
  // they take only the steps that hand them on, as the server runs them.
  const grouped = Boolean(query?.groupBy);
  if ((scriptRows || grouped) && !onlyShows) checkScriptRowSteps(path, node, report, { grouped });
  const rowVariables = grouped || scriptRows ? { ...variables, row: "map" } : table ? { ...variables, row: celSchema(table) } : variables;
  if (table && !grouped) rowTables.set(rowVariables.row, table);
  if (node.type === "list") checkList(path, node, { report, checkSteps, formula, rowVariables, icons, scripts });
  else if (node.type === "select") checkSelect(path, node, { report, formula, rowVariables, screenState });
  else checkChips(path, node, { report, checkSteps, formula, rowVariables });
}

/** The parts that show records besides a list (D-177): cards, picture tiles and a feed of entries. */
export const SHOWN_RECORDS = new Set(["cards", "gallery", "feed"]);
const DATED = new Set(["date", "datetime"]);

/**
 * The save check of cards, a gallery or a feed (D-177), with the screen check's own helpers: their lines and picture
 * are formulas of the row (or words), a tap opens the record, and they say something when empty. A feed's `time` is
 * the date or time field its entries are written at.
 */
export function checkShownRecords(path, node, parts) {
  const { report, checkSteps, formula, records, screenData, rowTables, variables, onlyShows } = parts;
  const table = records(node.rows, "list", `${path}.rows`);
  const query = screenData[DATA_REFERENCE.exec(String(node.rows || ""))?.[1]];
  const scriptRows = fromScript(query);
  if ((scriptRows || query?.groupBy) && !onlyShows) checkScriptRowSteps(path, node, report, { grouped: Boolean(query?.groupBy) });
  const rowVariables = table ? { ...variables, row: celSchema(table) } : scriptRows ? { ...variables, row: "map" } : variables;
  if (table) rowTables.set(rowVariables.row, table);
  if (node.title === undefined) report(`${path}.title`, 'is each record\'s first line: words, or a formula of the row such as "=row.name".');
  if (node.type === "gallery" && node.image === undefined) report(`${path}.image`, 'is each tile\'s picture, a formula of the row such as "=row.photo".');
  if (node.type === "feed" && node.text === undefined) report(`${path}.text`, 'is each entry\'s words, a formula of the row such as "=row.notes".');
  for (const key of ["title", "supporting", "overline", "image", "by", "text", "groupBy"]) {
    if (node[key] === undefined || typeof node[key] === "number") continue;
    if (typeof node[key] !== "string" || !node[key].trim()) report(`${path}.${key}`, 'is words, or a formula of the row such as "=row.name".');
    else formula(`${path}.${key}`, node[key], rowVariables);
  }
  if (node.type === "feed") {
    const field = table?.fields.find((entry) => !entry.obsolete && entry.key === node.time);
    if (table && !(field && DATED.has(field.type))) report(`${path}.time`, "is the date or time field each entry was written at.");
  }
  if (node.onOpen !== undefined) {
    if (!Array.isArray(node.onOpen) || !node.onOpen.length) report(`${path}.onOpen`, "needs at least one step, run on the record tapped.");
    else checkSteps(`${path}.onOpen`, node.onOpen, rowVariables);
  }
  if (node.empty !== undefined) checkEmpty(`${path}.empty`, node.empty, report);
  else if (!onlyShows) report(`${path}.empty`, 'is what it says when there are no records, in plain words, such as "No plants yet."');
}

/** A list's or table's empty state (D-167): plain words, shown under an icon when it has no rows. */
export function checkEmpty(path, empty, report) {
  if (typeof empty !== "string" || !/^[^=\s].{0,119}$/su.test(empty)) report(path, 'is what the list says when it has nothing, in plain words (at most 120 characters), such as "Nothing to buy."');
}

/** The save check of filter chips (D-167): a label and a selected state from each row, and steps a tap runs on it. */
export function checkChips(path, node, { report, checkSteps, formula, rowVariables }) {
  if (typeof node.label !== "string" || !node.label.trim()) report(`${path}.label`, 'is each chip\'s words: a formula of the row such as "=row.name".');
  else formula(`${path}.label`, node.label, rowVariables);
  if (typeof node.selected !== "string" || !node.selected.startsWith("=")) report(`${path}.selected`, 'is a formula of the row saying whether its chip is picked, such as "=row.id in state.chosen.split(\\",\\")".');
  else formula(`${path}.selected`, node.selected, rowVariables, "bool");
  if (!Array.isArray(node.do) || !node.do.length) report(`${path}.do`, "needs at least one step, run on the tapped chip's row.");
  else checkSteps(`${path}.do`, node.do, rowVariables);
}

/** The save check of a FAB (D-167), past its catalog's: words saying what it does, and its steps. */
export function checkFab(path, node, { report, checkSteps, variables }) {
  if (typeof node.label !== "string" || !node.label.trim()) report(`${path}.label`, 'is what the button does, in a few words or a formula, such as "Add an item".');
  if (!Array.isArray(node.do) || !node.do.length) report(`${path}.do`, "needs at least one step, such as { \"openDialog\": \"add\" }.");
  else checkSteps(`${path}.do`, node.do, variables);
}
