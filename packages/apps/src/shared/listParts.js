import { DATA_REFERENCE, isObject, someStep } from "./definitions.js";
import { celSchema } from "./formulas.js";
import { ICON_REFUSAL } from "./appIcons.js";
import { COLOUR_NAMES } from "./theme/index.js";
import { checkSelect } from "./choices.js";
import { checkBoundBox } from "./screenInputs.js";
import { checkPartOrder } from "./pieceOrder.js";
import { checkSelectMany, selectActions } from "./selectMany.js";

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
  if (swipe.icon !== undefined && !icons.includes(swipe.icon)) report(`${path}.icon`, ICON_REFUSAL);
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
/** An empty state's words (D-167): a list's, a table's, a records piece's, totals' or a chart's, plain and at most 120 characters. */
export const EMPTY_WORDS = PLAIN(120);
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
 * A form's section heading (Material 3's subheader) among its fields, `{ "heading": "Delivery" }`: plain words naming the
 * fields under it, and nothing else, so a field is never hidden inside one.
 */
export function checkFormHeading(path, item, report) {
  for (const key of Object.keys(item).filter((entry) => entry !== "heading")) report(`${path}.${key}`, 'a heading holds only "heading": put the field after it, as its own entry.');
  if (typeof item.heading !== "string" || !PLAIN_WORDS.test(item.heading)) {
    report(`${path}.heading`, 'is a section heading among the form\'s fields: { "heading": "Delivery" }, plain words of 1 to 40 characters naming the fields under it.');
  }
}

/** Whether steps (an `if`'s branches included) change a record. */
const updates = (steps) => someStep(steps, (step) => isObject(step.update));
const SAVES = 'is the steps that save what was typed, using "=input.value": a box showing a stored value saves it, e.g. [{ "update": { "record": "=data.item", "set": { "left": "=input.value" } } }].';
const SAVING_BOX = '{ "type": "input", "label": "Left", "inputType": "number", "value": "=data.item.left", "onSave": [{ "update": { "record": "=data.item", "set": { "left": "=input.value" } } }] }';
/** What input.value is in a saving box's steps: a number in a number or money box (money in cents), else words. */
export const savedValueType = (node) => (["number", "money"].includes(node?.inputType) ? "double" : "string");

/** The most a saving box's words hold: more is refused in words, never cut. */
const SAVED_TEXT = 500;
const PLAIN_DECIMAL = /^([-+]?)(\d+\.?\d*|\.\d+)$/u;
const NOT_NUMBER = Object.freeze({ refused: "Type a number.", code: "apps_input_not_number" });

/**
 * Money typed in units ("12.345", "-1.005") as whole cents, exactly as written: the digits are shifted, never multiplied
 * as a float (1.005 * 100 is 100.49999…), and half a cent rounds away from zero both ways. Null when it isn't a plain
 * decimal ("0x10", "1e3", "").
 * @param {unknown} typed
 * @returns {number | null}
 */
export function centsOf(typed) {
  const [, sign, digits] = PLAIN_DECIMAL.exec(String(typed ?? "").trim()) || [];
  if (digits === undefined) return null;
  const cents = Math.round(Number(`${digits}e2`));
  return sign === "-" && cents ? -cents : cents;
}

/**
 * What a saving box's steps get as input.value from what was typed, trimmed (runtime.js action), or why it can't be
 * saved (`refused`, the server's words, and its `code`): words of at most 500 characters; in a number box a number; in a
 * money box an amount in units, only as a plain decimal ("4.99", never "0x10" or "1e3"), saved as whole cents rounded on
 * its digits as written, half a cent away from zero (1.005 is 101 cents, where 1.005 * 100 is 100.49999…).
 * @returns {{ value: string | number } | { refused: string, code: string }}
 */
export function savedInput(node, typed) {
  const text = String(typed ?? "").trim();
  if (text.length > SAVED_TEXT) return { refused: `At most ${SAVED_TEXT} characters.`, code: "apps_input_too_long" };
  if (savedValueType(node) === "string") return { value: text };
  if (node.inputType === "money") {
    const cents = centsOf(text);
    return cents === null ? NOT_NUMBER : { value: cents };
  }
  const number = text === "" ? NaN : Number(text);
  return Number.isFinite(number) ? { value: number } : NOT_NUMBER;
}

/**
 * What a saving box's − (`sign` -1) or + (1) saves (D-330, amended): `value` moved by `step`, to as many decimals as
 * either has, so 0.2 + 0.1 is 0.3, never 0.30000000000000004. Shared by the box (AppSaveInput.vue) and a tryout's press.
 * @param {number} value
 * @param {number} step
 * @param {1 | -1} sign
 */
export function steppedValue(value, step, sign) {
  const places = Math.max(...[value, step].map((each) => (String(each).split(".")[1] || "").length));
  return Number((value + sign * step).toFixed(places));
}

/**
 * An input: a box bound to a screen value (`bind`), or a quick-add box, whose Enter runs `onEnter` with what was typed
 * as input.value, then clears, bound or not; its `suggest` names a list whose records' titles are offered as the person
 * types, searched on the server as a list's search box is. A view's box only searches (its catalog refuses the rest).
 * A box setting one stored value (Material 3's text field) shows `value` and, on Enter or on leaving it changed, runs
 * `onSave` with what was typed as input.value, a number in a number or money box; it keeps what was typed. A quick add
 * only adds: its Enter changing a record is that box instead.
 */
export function checkInput(path, node, { report, checkSteps, variables, onlyShows, screenData, screenState, tableNamed }) {
  const saving = node.onSave !== undefined;
  if (saving && !onlyShows) {
    if (node.bind !== undefined) report(`${path}.bind`, "a box that saves a stored value keeps no screen value: leave bind out.");
    if (node.icon !== undefined) report(`${path}.icon`, "a box that saves a stored value has no leading icon (Material 3): its label says what it holds.");
  } else if (node.bind !== undefined || onlyShows || node.onEnter === undefined) {
    const [scope, name] = String(node.bind || "").split(".");
    if (scope !== "state" || !(name in screenState)) report(`${path}.bind`, "must be state.<name> of a declared state value.");
  }
  // A search bar (Material 3) has no helper text or suffix; every other box may have both.
  const search = node.icon === "search" && node.onEnter === undefined;
  for (const key of ["hint", "suffix"]) {
    if (search && node[key] !== undefined) report(`${path}.${key}`, "a search bar has no helper text or suffix (Material 3): its label says what it finds.");
  }
  if (!search) checkFieldWords(path, node, report);
  // A date, date and time, yes/no or choice box keeps a screen value of its kind (D-334), a view's too.
  checkBoundBox(path, node, { report, screenState });
  if (onlyShows) return;
  if (node.inputType === "money" && !saving) report(`${path}.inputType`, "money is for a box that saves a money field (value and onSave); a box keeping a screen value is text or number.");
  if (node.onEnter !== undefined && saving) {
    report(`${path}.onEnter`, "a box either adds what was typed (onEnter, a quick add) or saves one stored value (value and onSave), not both.");
  } else if (node.onEnter !== undefined && updates(node.onEnter)) {
    report(`${path}.onEnter`, `a quick add adds what was typed; setting a stored value is a box that shows it and saves it: ${SAVING_BOX}.`);
  } else if (node.onEnter !== undefined) {
    if (!Array.isArray(node.onEnter) || !JSON.stringify(node.onEnter).includes("input.value")) {
      report(`${path}.onEnter`, 'is the steps that add what was typed, using "=input.value", e.g. [{ "create": { "table": "items", "values": { "name": "=input.value" } } }].');
    }
    checkSteps(`${path}.onEnter`, node.onEnter, { ...variables, input: { value: "string" } });
  }
  if (saving && node.value === undefined) {
    report(`${path}.value`, 'is the stored value the box shows, a formula such as "=data.item.left": a box with onSave starts at it and saves over it.');
  }
  if (node.value !== undefined && !saving) report(`${path}.onSave`, SAVES);
  if (saving) {
    if (!Array.isArray(node.onSave) || !JSON.stringify(node.onSave).includes("input.value")) report(`${path}.onSave`, SAVES);
    checkSteps(`${path}.onSave`, node.onSave, { ...variables, input: { value: savedValueType(node) } });
    checkSavedKind(path, node, { report, screenData, tableNamed });
  }
  // Material 3's − and + (D-330, amended): each tap saves the value plus or minus the step, so only a box saving a number has one.
  if (node.step !== undefined && !(saving && savedValueType(node) === "double" && typeof node.step === "number" && node.step > 0 && Number.isFinite(node.step))) {
    report(`${path}.step`, 'is how much − and + change the value: a number above 0, on a box saving a number or money (value and onSave, inputType "number" or "money").');
  }
  if (node.suggest === undefined) return;
  const query = screenData[DATA_REFERENCE.exec(String(node.suggest))?.[1]];
  if (node.onEnter === undefined) {
    report(`${path}.suggest`, "suggests only in a quick-add box: give the input onEnter steps too.");
  } else if (!isObject(query) || !query.from || query.groupBy || query.script) {
    report(`${path}.suggest`, 'is "=data.<list>", a list query of this screen whose records\' titles are offered as the person types.');
  }
}

/**
 * A saving box showing one field of a record (`"=data.<query>.<field>"`) is that field's kind: a money field's box is
 * "money", typed in units and saved in cents, and only a money field's is. A number box would save 12 as 12 cents, and a
 * money box a number times 100.
 */
function checkSavedKind(path, node, { report, screenData, tableNamed }) {
  const [, name, key] = /^=data\.(\w+)\.(\w+)$/u.exec(String(node.value ?? "")) || [];
  const query = name ? screenData[name] : null;
  const table = isObject(query) ? tableNamed(query.record || query.from) : null;
  const field = table?.fields.find((entry) => !entry.obsolete && entry.key === key);
  if (!field) return;
  if (field.type === "money" && node.inputType !== "money") {
    report(`${path}.inputType`, `is "money" for a box saving a money field (${key}): it is typed in units and saved in cents.`);
  } else if (field.type !== "money" && node.inputType === "money") {
    report(`${path}.inputType`, `money is for a box saving a money field, and ${key} isn't one: make the box "number" for a number field.`);
  }
}

// A script's rows (D-166): the server can't read such a row again from a table, so whatever a browser sends of it is
// only ever handed to a script (which works through the person's access, as every script does) or shown; a step that
// would change "the row" itself, or make a record from it, is refused.
const SCRIPT_ROW_STEPS = new Set(["runScript", "go", "notify", "celebrate", "openDialog", "closeDialog", "set", "if", "open", "copy", "share"]);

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

/**
 * A list's row formulas, as key paths in the part: its lines, its headings, its avatar, its icon and the icon's tone, its
 * checkbox's state, its text.
 */
const LIST_FORMULAS = [
  ["title"], ["supporting"], ["overline"], ["groupBy"], ["leading", "avatar"], ["leading", "icon"], ["leading", "tone"], ["leading", "checkbox", "checked"], ["trailing", "text"], ["trailing", "chip", "value"], ["trailing", "chip", "tone"], ["colour"],
  ["trailing", "button", "showIf"], ["trailing", "switch", "checked"], ["life", "used"], ["life", "days"], ["life", "label"]
];
const CHIP_FORMULAS = [["label"], ["selected"]];
// A select's choices (D-283): each one's words and what it puts in its screen value.
const SELECT_FORMULAS = [["option"], ["value"]];
// Cards' and a gallery's lines, picture, headings and status chip (D-334); a feed's lines.
const SHOWN_FORMULAS = [["title"], ["supporting"], ["overline"], ["image"], ["by"], ["text"], ["groupBy"], ["chip", "value"], ["chip", "tone"]];
const formulaPaths = (node) =>
  (node?.type === "list" ? LIST_FORMULAS : node?.type === "chips" ? CHIP_FORMULAS : node?.type === "select" ? SELECT_FORMULAS : ["cards", "gallery", "feed"].includes(node?.type) ? SHOWN_FORMULAS : []);
const valueAt = (node, keys) => keys.reduce((value, key) => (isObject(value) || Array.isArray(value) ? value[key] : undefined), node);
/** A card's buttons (D-328): the ones that are objects, with their place in `actions`. */
const cardActions = (node) => (node?.type === "cards" && Array.isArray(node.actions) ? node.actions.map((action, index) => [action, index]).filter(([action]) => isObject(action)) : []);

/** A list's or chips' row formulas that are there: [their place ("leading.checkbox.checked"), the formula]. */
export function rowFormulas(node) {
  return allFormulaPaths(node).map((keys) => [placeOf(keys), valueAt(node, keys)]).filter(([, value]) => value !== undefined);
}

/** A formula's place as the save check names it ("trailing.button.showIf", "actions[0].showIf"). */
const placeOf = (keys) => keys.map((key, index) => (typeof key === "number" ? `[${key}]` : `${index ? "." : ""}${key}`)).join("");

/** A list's menu items' places in its `trailing.menu`, for each one's question (`confirm`). */
const menuPlaces = (node) => (node?.type === "list" && isObject(node.trailing) && Array.isArray(node.trailing.menu) ? node.trailing.menu.map((_item, index) => index) : []);

/** The part's row formulas' key paths, a card's buttons' and a list's menu items' questions and showIf among them (D-328). */
const allFormulaPaths = (node) => [
  ...formulaPaths(node),
  ...cardActions(node).flatMap(([, index]) => [["actions", index, "confirm"], ["actions", index, "showIf"]]),
  ...menuPlaces(node).flatMap((index) => [["trailing", "menu", index, "confirm"], ["trailing", "menu", index, "showIf"]]),
  ...(node?.type === "list" ? selectActions(node).map(([, index]) => ["select", "actions", index, "confirm"]) : [])
];

/**
 * The labels of a row's buttons (its trailing button and ⋮ menu items, a card's buttons) that show on it, as
 * `holds(showIf, place)` works each one's showIf out for the row ("trailing/menu/0/showIf"); null when none has a
 * showIf, so every row offers the same.
 */
export function shownRowButtons(node, holds) {
  const trailing = node?.type === "list" && isObject(node.trailing) ? node.trailing : {};
  const buttons = [
    ...(isObject(trailing.button) ? [[trailing.button, "trailing/button"]] : []),
    ...menuPlaces(node).map((index) => [trailing.menu[index], `trailing/menu/${index}`]),
    ...cardActions(node).map(([action, index]) => [action, `actions/${index}`])
  ].filter(([button]) => isObject(button));
  if (!buttons.some(([button]) => button.showIf !== undefined)) return null;
  return buttons.filter(([button, place]) => button.showIf === undefined || holds(button.showIf, `${place}/showIf`) === true).map(([button]) => button.label);
}

/** Each of a list's or chips' row formulas replaced by `convert(formula, place)`, in place (a definition's own copy). */
export function mapRowFormulas(node, convert) {
  for (const keys of allFormulaPaths(node)) {
    const holder = valueAt(node, keys.slice(0, -1));
    const key = keys.at(-1);
    if (isObject(holder) && holder[key] !== undefined) holder[key] = convert(holder[key], placeOf(keys));
  }
}

/**
 * Where a list's or chips' steps sit, each run on a row: [its path under the part, as the runtime names it
 * ("leading/checkbox/do", "trailing/menu/0/do"), the steps]. A table's are its own (onRowClick, rowActions, swipe).
 */
export function rowStepPlaces(node) {
  if (node?.type === "chips") return node.do === undefined ? [] : [["do", node.do]];
  if (["cards", "gallery", "feed"].includes(node?.type)) {
    return [
      ["onOpen", node.onOpen],
      ...cardActions(node).flatMap(([action, index]) => [[`actions/${index}/do`, action.do], [`actions/${index}/undo`, action.undo]])
    ].filter(([, steps]) => steps !== undefined);
  }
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
    ["trailing/switch/do", isObject(trailing.switch) ? trailing.switch.do : undefined],
    ["trailing/switch/undo", isObject(trailing.switch) ? trailing.switch.undo : undefined],
    ["swipe/do", swipe.do],
    ["swipe/undo", swipe.undo],
    // A selection's actions and their Undo (D-334, selectMany.js), each run on the rows picked.
    ...selectActions(node).flatMap(([action, index]) => [[`select/actions/${index}/do`, action.do], [`select/actions/${index}/undo`, action.undo]])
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
  // Only a tick that sets the box's field alone: setting it back would leave anything else it set (the day it was done).
  if (!field || !isObject(update) || update.record !== "=row" || !isObject(update.set) || Object.keys(update.set).length !== 1) return null;
  const value = update.set[field];
  return value === true || value === "=true" ? [{ update: { record: "=row", set: { [field]: false } } }] : null;
}

/**
 * A row's control as a screen reader names it (AppList.vue, and a tryout's rows): its label and the row's title ("In use:
 * cli"), or whichever of the two isn't empty.
 */
export const rowControlName = (label, title) => (label && title ? `${label}: ${title}` : label || title);

/** A runtime place ("trailing/menu/0/do") as the save check names it ("trailing.menu[0].do"). */
export const dottedPlace = (place) => place.replace(/\/(\d+)/gu, "[$1]").replace(/\//gu, ".");

const PLAIN_WORDS = /^[^=\s].{0,39}$/su;
const LEADING = 'is one of { "icon": "check" } (or a formula of the row giving an icon, with a "tone"), { "avatar": "=row.photo" } or { "checkbox": { "checked": "=row.done", "do": [steps], "undo": [steps] } }.';
const TRAILING = 'is one of { "text": "=row.amount" }, { "chip": { "value": "=row.state", "tone": "=row.late ? \\"danger\\" : \\"neutral\\"" } }, { "button": { "label": "Remove", "icon": "close", "do": [steps] } }, { "menu": [{ "label": "Edit", "do": [steps] }] } or { "switch": { "checked": "=row.on", "do": [steps], "undo": [steps] } }.';
/** An on/off setting at a row's end (Material 3's switch): its state, a flip's steps and Undo's. */
const SWITCH =
  'is { "checked": "=row.on", "label": "Reminders", "do": [steps], "undo": [steps] } (label optional): whether it\'s on, what a flip does and how Undo puts it back; the steps read the row to know which way, such as { "update": { "record": "=row", "set": { "on": "=row.on != true" } } }.';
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
  // rows its `showIf` keeps (D-171); a menu's buttons are label, icon, do and `confirm`, the question it asks first, in
  // words or a formula of the row, and shown on the rows their `showIf` keeps (a choice field's moves, D-334).
  const button = (at, value, { trailing = false } = {}) => {
    if (!isObject(value)) return report(at, 'is { "label": "Remove", "icon": "close", "do": [steps] }.');
    const keys = trailing ? ["label", "icon", "do", "undo", "showIf"] : ["label", "icon", "do", "confirm", "showIf"];
    for (const key of Object.keys(value)) {
      if (!keys.includes(key)) report(`${at}.${key}`, trailing ? "a button on an item has only label, icon, do, undo and showIf." : "a button in an item's menu has only label, icon, do, confirm and showIf.");
    }
    if (!trailing && value.confirm !== undefined) {
      if (typeof value.confirm !== "string" || !value.confirm.trim()) report(`${at}.confirm`, 'is the question asked first, in words or a formula of the row, such as "Remove this item?".');
      else if (value.confirm.startsWith("=")) formula(`${at}.confirm`, value.confirm, rowVariables);
    }
    if (typeof value.label !== "string" || !PLAIN_WORDS.test(value.label)) report(`${at}.label`, 'is the action\'s name in plain words, 1 to 40 characters, such as "Remove".');
    if (value.icon !== undefined && !icons.includes(value.icon)) report(`${at}.icon`, ICON_REFUSAL);
    steps(`${at}.do`, value.do, "");
    // A button that changes records by a script is a tap that may slip: it has its undo (D-176).
    const writing = trailing && value.undo === undefined ? scriptsThatWrite(value.do, scripts) : [];
    if (writing.length) report(`${at}.undo`, undoWanted(writing));
    if (trailing && value.undo !== undefined) steps(`${at}.undo`, value.undo, ", undoing it");
    if (value.showIf !== undefined) {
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
    // An icon may take its tone beside it (D-334); every other leading part is alone.
    const [kind, ...more] = isObject(node.leading) ? Object.keys(node.leading).filter((key) => key !== "tone" || !("icon" in node.leading)) : [];
    const value = kind && node.leading[kind];
    if (more.length || !["icon", "avatar", "checkbox"].includes(kind)) {
      report(`${path}.leading`, LEADING);
    } else if (kind === "icon") {
      checkRowIcon(`${path}.leading`, node.leading, { report, formula, rowVariables, icons });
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
    } else if (more.length || !["text", "chip", "button", "menu", "switch"].includes(kind)) {
      report(`${path}.trailing`, TRAILING);
    } else if (kind === "text") {
      line(`${path}.trailing.text`, node.trailing.text);
    } else if (kind === "chip") {
      checkRowChip(`${path}.trailing.chip`, node.trailing.chip, { report, line, formula, rowVariables });
    } else if (kind === "button") {
      button(`${path}.trailing.button`, node.trailing.button, { trailing: true });
    } else if (kind === "switch") {
      checkRowSwitch(`${path}.trailing.switch`, node.trailing.switch, { report, steps, formula, rowVariables });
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

/**
 * A row's on/off setting (Material 3's switch, at the row's end): `checked`, a formula of the row saying it's on; `do`,
 * what a flip runs on the row, saved at once, whose steps read the row to know which way it goes; `undo`, always given,
 * what the snackbar's Undo runs; `label`, plain words for what it turns on, which the snackbar says.
 */
function checkRowSwitch(path, value, { report, steps, formula, rowVariables }) {
  if (!isObject(value)) return report(path, SWITCH);
  for (const key of Object.keys(value)) if (!["checked", "label", "do", "undo"].includes(key)) report(`${path}.${key}`, "a switch has only checked, label, do and undo.");
  if (typeof value.checked !== "string" || !value.checked.startsWith("=")) report(`${path}.checked`, 'is a formula of the row saying whether it\'s on, such as "=row.reminders".');
  else formula(`${path}.checked`, value.checked, rowVariables, "bool");
  if (value.label !== undefined && (typeof value.label !== "string" || !PLAIN_WORDS.test(value.label))) report(`${path}.label`, 'is what the switch turns on, in plain words, 1 to 40 characters, such as "Reminders".');
  steps(`${path}.do`, value.do, ", flipping it");
  steps(`${path}.undo`, value.undo, ", putting the flip back (the snackbar's Undo)");
}

/**
 * A list item's leading icon (D-334): an icon, or a formula of the row giving one's name (a name the platform hasn't
 * draws its neutral dot), and its `tone`, one of a chip's or a formula of the row giving one, so a row says its status
 * at a glance (a green tick when done, an amber clock while waiting).
 */
function checkRowIcon(path, leading, { report, formula, rowVariables, icons }) {
  if (isFormulaText(leading.icon)) formula(`${path}.icon`, leading.icon, rowVariables, "string");
  else if (!icons.includes(leading.icon)) report(`${path}.icon`, ICON_REFUSAL);
  if (leading.tone === undefined) return;
  if (isFormulaText(leading.tone)) formula(`${path}.tone`, leading.tone, rowVariables, "string");
  else if (!CHIP_TONES.includes(leading.tone)) report(`${path}.tone`, `is the icon's tone: one of ${CHIP_TONES.join(", ")}, or a formula of the row giving one.`);
}
const isFormulaText = (value) => typeof value === "string" && value.startsWith("=");

/** A card's status chip (D-334), as a list row's is: { "value": "=row.state", "tone": … }. */
const CARD_CHIP = 'is { "value": "=row.state", "tone": "=row.late ? \\"danger\\" : \\"neutral\\"" } (tone optional): the status each card shows as a chip.';

/**
 * A status chip on each row, card or tile (D-177, amended; D-334): its words, and a tone (one of the chip's, or a formula
 * of the row giving one); a choice field's chip takes its value's own look when it gives none. `refusal` is what a chip
 * that isn't one is told.
 */
export function checkRowChip(path, chip, { report, line, formula, rowVariables, refusal = TRAILING }) {
  if (!isObject(chip) || chip.value === undefined || Object.keys(chip).some((key) => !["value", "tone"].includes(key))) {
    report(path, refusal);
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
  if (node.type === "list") {
    // A list in its own order (D-334, pieceOrder.js): a number field of its table, its query sorted by it.
    checkPartOrder(path, node, { table: scriptRows ? null : table, query, report });
    checkList(path, node, { report, checkSteps, formula, rowVariables, icons, scripts });
    // Rows picked together (D-334, selectMany.js): a list of the table's own records, its actions run once on them all.
    const selecting = { report, checkSteps, formula, variables, rowTables, table, scriptRows, grouped, icons, scripts };
    if (node.select !== undefined) checkSelectMany(path, node, selecting);
  } else if (node.type === "select") {
    checkSelect(path, node, { report, formula, rowVariables, screenState });
  } else {
    checkChips(path, node, { report, checkSteps, formula, rowVariables });
  }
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
  const { report, checkSteps, formula, records, screenData, rowTables, variables, onlyShows, icons = [], scripts = null } = parts;
  const table = records(node.rows, "list", `${path}.rows`);
  const query = screenData[DATA_REFERENCE.exec(String(node.rows || ""))?.[1]];
  const scriptRows = fromScript(query);
  if ((scriptRows || query?.groupBy) && !onlyShows) checkScriptRowSteps(path, node, report, { grouped: Boolean(query?.groupBy) });
  const rowVariables = table ? { ...variables, row: celSchema(table) } : scriptRows ? { ...variables, row: "map" } : variables;
  if (table) rowTables.set(rowVariables.row, table);
  if (node.type === "cards") checkPartOrder(path, node, { table: scriptRows ? null : table, query, report });
  if (node.title === undefined) report(`${path}.title`, 'is each record\'s first line: words, or a formula of the row such as "=row.name".');
  if (node.type === "gallery" && node.image === undefined) report(`${path}.image`, 'is each tile\'s picture, a formula of the row such as "=row.photo".');
  if (node.type === "feed" && node.text === undefined) report(`${path}.text`, 'is each entry\'s words, a formula of the row such as "=row.notes".');
  for (const key of ["title", "supporting", "overline", "image", "by", "text", "groupBy"]) {
    if (node[key] === undefined || typeof node[key] === "number") continue;
    if (typeof node[key] !== "string" || !node[key].trim()) report(`${path}.${key}`, 'is words, or a formula of the row such as "=row.name".');
    else formula(`${path}.${key}`, node[key], rowVariables);
  }
  // A card's or a tile's status chip (D-334); a feed's entries are words, with none (its catalog refuses one).
  if (node.chip !== undefined && node.type !== "feed") checkCardChip(`${path}.chip`, node.chip, { report, formula, rowVariables });
  if (node.type === "feed") {
    const field = table?.fields.find((entry) => !entry.obsolete && entry.key === node.time);
    if (table && !(field && DATED.has(field.type))) report(`${path}.time`, "is the date or time field each entry was written at.");
  }
  if (node.onOpen !== undefined) {
    if (!Array.isArray(node.onOpen) || !node.onOpen.length) report(`${path}.onOpen`, "needs at least one step, run on the record tapped.");
    else checkSteps(`${path}.onOpen`, node.onOpen, rowVariables);
  }
  const actionsParts = { report, checkSteps, formula, rowVariables, icons, scripts };
  if (node.actions !== undefined || node.onCard !== undefined) checkCardActions(path, node, actionsParts);
  if (node.empty !== undefined) checkEmpty(`${path}.empty`, node.empty, report);
  else if (!onlyShows) report(`${path}.empty`, 'is what it says when there are no records, in plain words, such as "No plants yet."');
}

/** A card's, a tile's or a board card's status chip (D-334): its words a line of the record, as a list row's chip. */
export function checkCardChip(path, chip, { report, formula, rowVariables }) {
  const line = (at, value) => {
    if (typeof value === "number") return;
    if (typeof value !== "string" || !value.trim()) report(at, 'is the chip\'s words: words, or a formula of the row such as "=row.status".');
    else formula(at, value, rowVariables);
  };
  checkRowChip(path, chip, { report, line, formula, rowVariables, refusal: CARD_CHIP });
}

/** The most buttons a card shows on itself (D-328): past these, the rest are in its ⋮ menu. */
export const CARD_BUTTONS_MOST = 5;
const CARD_ACTIONS_MOST = 10;

/**
 * A card's buttons (D-328, Material 3's card actions): `actions`, each { label, icon, do, confirm, undo, showIf }: its
 * Undo as a list item's trailing button's, its question asked first (`confirm`, D-334) as a list item's menu item's, in
 * words or a formula of the card's record; the first `onCard` of them (all, up to five, when it doesn't say) on the card,
 * the rest in its ⋮ menu. Only cards have them.
 */
function checkCardActions(path, node, { report, checkSteps, formula, rowVariables, icons, scripts }) {
  if (node.type !== "cards") return report(`${path}.actions`, "only cards have buttons; a gallery or a feed opens its record.");
  if (!Array.isArray(node.actions) || !node.actions.length || node.actions.length > CARD_ACTIONS_MOST) {
    report(`${path}.actions`, `is a list of 1 to ${CARD_ACTIONS_MOST} buttons, each { "label": "Add 10%", "icon": "add", "do": [steps] }.`);
  }
  const most = Math.min(Array.isArray(node.actions) ? node.actions.length : 0, CARD_BUTTONS_MOST);
  if (node.onCard !== undefined && !(Number.isInteger(node.onCard) && node.onCard >= 0 && node.onCard <= most)) {
    report(`${path}.onCard`, `is how many of the buttons show on the card, 0 to ${most}; the rest are in its ⋮ menu.`);
  }
  (Array.isArray(node.actions) ? node.actions : []).forEach((action, index) => {
    const at = `${path}.actions[${index}]`;
    if (!isObject(action)) return report(at, 'is { "label": "Add 10%", "icon": "add", "do": [steps] }.');
    for (const key of Object.keys(action)) {
      if (!["label", "icon", "do", "confirm", "undo", "showIf"].includes(key)) report(`${at}.${key}`, "a card's button has only label, icon, do, confirm, undo and showIf.");
    }
    if (action.confirm !== undefined) {
      if (typeof action.confirm !== "string" || !action.confirm.trim()) report(`${at}.confirm`, 'is the question asked first, in words or a formula of the card\'s record, such as "Remove this item?".');
      else if (action.confirm.startsWith("=")) formula(`${at}.confirm`, action.confirm, rowVariables);
    }
    if (typeof action.label !== "string" || !PLAIN_WORDS.test(action.label)) report(`${at}.label`, 'is the action\'s name in plain words, 1 to 40 characters, such as "Add 10%".');
    if (action.icon !== undefined && !icons.includes(action.icon)) report(`${at}.icon`, ICON_REFUSAL);
    if (!Array.isArray(action.do) || !action.do.length) report(`${at}.do`, "needs at least one step, run on the card's record.");
    else checkSteps(`${at}.do`, action.do, rowVariables);
    // A button that changes records by a script is a tap that may slip: it has its undo (D-176).
    const writing = action.undo === undefined ? scriptsThatWrite(action.do, scripts) : [];
    if (writing.length) report(`${at}.undo`, undoWanted(writing));
    if (action.undo !== undefined) {
      if (!Array.isArray(action.undo) || !action.undo.length) report(`${at}.undo`, "needs at least one step, undoing it.");
      else checkSteps(`${at}.undo`, action.undo, rowVariables);
    }
    if (action.showIf !== undefined) {
      if (typeof action.showIf !== "string" || !action.showIf.startsWith("=")) report(`${at}.showIf`, 'is a formula of the record saying whether the button shows on its card, such as "=row.left < 100".');
      else formula(`${at}.showIf`, action.showIf, rowVariables, "bool");
    }
  });
}

/** A list's or table's empty state (D-167): plain words, shown under an icon when it has no rows. */
export function checkEmpty(path, empty, report) {
  if (typeof empty !== "string" || !EMPTY_WORDS.test(empty)) report(path, 'is what the list says when it has nothing, in plain words (at most 120 characters), such as "Nothing to buy."');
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
