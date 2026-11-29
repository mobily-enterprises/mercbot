import { isObject } from "./definitions.js";

// Lists with headings, swipe and Undo, and quick add, for every app (D-165): the save check of a table's swipe and of
// a quick-add box (an input with `onEnter`), with the screen check's own report and step check (check.js).
const DATA_REFERENCE = /^=data\.(\w+)$/u;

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
  if (typeof swipe.label !== "string" || !/^[^=\s].{0,39}$/su.test(swipe.label)) {
    report(`${path}.label`, 'is the action\'s name in plain words, 1 to 40 characters, such as "Remove".');
  }
  if (swipe.icon !== undefined && !icons.includes(swipe.icon)) report(`${path}.icon`, `must be one of: ${icons.join(", ")}.`);
  if (!Array.isArray(swipe.do) || !swipe.do.length) report(`${path}.do`, "needs at least one step, run on the swiped row.");
  else checkSteps(`${path}.do`, swipe.do, rowVariables);
  checkSteps(`${path}.undo`, swipe.undo, rowVariables);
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

/** Why a step can't run on a script's row, for the save check and the server alike. */
export const scriptRowMessage = (kind) =>
  `a script's row isn't a record this screen can change with "${kind}": hand its fields to a script instead, as { "runScript": { "script": "<action>", "input": { "id": "=row.id" } } }.`;

/** The save check of a script's rows' steps: its tap, its row buttons' and its swipe's. */
export function checkScriptRowSteps(path, node, report) {
  const lists = [
    ["onRowClick", node.onRowClick],
    ...(Array.isArray(node.rowActions) ? node.rowActions.map((action, index) => [`rowActions[${index}].do`, action?.do]) : []),
    ["swipe.do", node.swipe?.do],
    ["swipe.undo", node.swipe?.undo]
  ];
  for (const [at, steps] of lists) {
    const refused = scriptRowRefusal(steps);
    if (refused) report(`${path}.${at}`, scriptRowMessage(refused));
  }
}
