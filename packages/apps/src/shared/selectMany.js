import { ICON_REFUSAL } from "./appIcons.js";
import { isObject, someStep } from "./definitions.js";
import { scriptsThatWrite } from "./listParts.js";

// Select many (D-334): a list of a table's records (a records piece's `select`, or a list part's) whose rows can be
// picked together, Material 3's selection: Select puts each row's checkbox in its leading place, a bar says how many are
// picked and holds the actions, and an action runs its steps once on the rows picked, as `rows` (their records, at most
// SELECTED_MOST). Its steps change them all with "=rows": an update of "=rows" works its set out on each picked record as
// `row`, and a markObsolete of "=rows" puts each away. An action that changes them asks first (`confirm`, words or a
// formula of `rows`) or offers Undo (`undo`, its own steps on the same rows), since a slip changes many records at once.
// The server reads the picked ids again through the list's own query, as the person (runtime.js), never trusting more.
//   "select": { "actions": [{ "label": "Approve", "icon": "done", "do": [{ "update": { "record": "=rows", "set": {
//     "status": "Approved" } } }], "undo": [{ "update": { "record": "=rows", "set": { "status": "Pending" } } }] }] }

/** The most rows picked at once: a page of a list's, as the data gate reads at most (PAGE_MAX). */
export const SELECTED_MOST = 200;
/** The most actions a selection's bar holds side by side on a phone. */
export const SELECT_ACTIONS_MOST = 3;
const ACTION_KEYS = ["label", "icon", "do", "confirm", "undo"];
const LABEL = /^[^=\s].{0,39}$/su;
const SHAPE = `is { "actions": [1 to ${SELECT_ACTIONS_MOST} actions] }, each { "label": "Approve", "icon"?, "do": [steps on "=rows", the rows picked], "confirm"?, "undo"? }.`;

/** A list's selection actions, each with its place among them, or none. */
export const selectActions = (node) => (isObject(node?.select) && Array.isArray(node.select.actions)
  ? node.select.actions.map((action, index) => [action, index]).filter(([action]) => isObject(action))
  : []);

/** Whether steps change records themselves: a create, update or markObsolete step, inside an `if` too. */
const changesRecords = (steps) => someStep(steps, (step) => ["create", "update", "markObsolete"].some((kind) => kind in step));

/**
 * The save check of a list's `select` (D-334), with the screen check's own helpers: only a list of a table's own records
 * (never a script's rows or a totals query's groups) picks rows; each action's steps, its Undo and its question see
 * `rows` and never one `row` (`selectVariables`, which `rowTables` maps to the table, so "=rows" names its records).
 */
export function checkSelectMany(path, node, parts) {
  const { report, checkSteps, formula, variables, rowTables, table, scriptRows, grouped, icons, scripts } = parts;
  const at = `${path}.select`;
  if (scriptRows || grouped || !table) return report(at, "only a list of a table's own records can pick rows: a script's rows and a totals query's groups aren't records to change together.");
  const actions = isObject(node.select) && Array.isArray(node.select.actions) ? node.select.actions : [];
  const extra = isObject(node.select) ? Object.keys(node.select).filter((key) => key !== "actions") : [];
  if (!actions.length || actions.length > SELECT_ACTIONS_MOST || extra.length) return report(at, SHAPE);
  const { row: _row, ...screenVariables } = variables;
  const selectVariables = { ...screenVariables, rows: "list" };
  rowTables.set(selectVariables, table);
  actions.forEach((action, index) => {
    const place = `${at}.actions[${index}]`;
    if (!isObject(action)) return report(place, SHAPE);
    for (const key of Object.keys(action)) if (!ACTION_KEYS.includes(key)) report(`${place}.${key}`, "a selection's action has only label, icon, do, confirm and undo.");
    if (typeof action.label !== "string" || !LABEL.test(action.label)) report(`${place}.label`, 'is the action\'s name in plain words, 1 to 40 characters, such as "Approve".');
    if (action.icon !== undefined && !icons.includes(action.icon)) report(`${place}.icon`, ICON_REFUSAL);
    if (!Array.isArray(action.do) || !action.do.length) report(`${place}.do`, 'needs at least one step, run once on the rows picked, such as { "update": { "record": "=rows", "set": { … } } }.');
    else checkSteps(`${place}.do`, action.do, selectVariables);
    if (action.undo !== undefined) {
      if (!Array.isArray(action.undo) || !action.undo.length) report(`${place}.undo`, "needs at least one step, undoing it on the same rows.");
      else checkSteps(`${place}.undo`, action.undo, selectVariables);
    }
    if (action.confirm !== undefined) {
      if (typeof action.confirm !== "string" || !action.confirm.trim()) report(`${place}.confirm`, 'is the question asked first, in words or a formula of rows, such as "=\\"Approve \\" + string(size(rows)) + \\" orders?\\"".');
      else if (action.confirm.startsWith("=")) formula(`${place}.confirm`, action.confirm, selectVariables, "string");
    }
    // Putting records away has its own rule (screenShape.js checkPutsAway); any other change of many records asks or undoes.
    const changes = changesRecords(action.do) || scriptsThatWrite(action.do, scripts).length > 0;
    const putsAway = someStep(action.do, (step) => "markObsolete" in step);
    if (changes && !putsAway && action.confirm === undefined && action.undo === undefined) {
      report(place, `changes every row picked at once, so it asks first or offers Undo: give it "confirm", such as "${action.label} the ${table.label.toLowerCase()} picked?", or "undo" steps that take it back.`);
    }
  });
}
