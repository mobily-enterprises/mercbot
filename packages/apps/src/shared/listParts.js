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
