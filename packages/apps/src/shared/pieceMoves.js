import { movesFrom } from "./choiceMoves.js";
import { isObject } from "./definitions.js";
import { fieldsOf } from "./library.js";

// A records piece's moves (D-334): a piece over a choice field with moves (`"moves": "stage"`, or true for its table's
// first such field) offers each row the moves its value allows, as a list's ⋮ menu, cards' buttons or a record page's
// top-bar actions. Each move is one button setting the field, shown on the rows it may move from (its `showIf`), and to
// the roles the move is kept to, so the Builder never writes showIf button pairs for them; the data gate still holds
// every save to the moves. Buttons the Builder writes by hand that only set such a field to fixed values are refused,
// pointing at the moves.

const hasMoves = (field) => field?.type === "choice" && isObject(field.options?.moves);
// A move's label as the menu and buttons show it, within a button's 40 characters.
const MOST_LABEL = 40;
// A move's icon, the same for every move: in a bar, where it shows as an icon button, its label is its name.
const MOVE_ICON = "flag";

/** The choice field a piece's `moves` setting names (true: the table's first with moves), or null. */
export function movesField(table, setting) {
  if (setting === true) return fieldsOf(table).find(hasMoves) || null;
  if (typeof setting !== "string") return null;
  const field = fieldsOf(table).find((entry) => entry.key === setting);
  return hasMoves(field) ? field : null;
}

/** The save check of a piece's `moves`: a choice field of its table with moves, or true when it has one. */
export function checkPieceMoves(at, node, table, refuse) {
  if (node.moves === undefined) return;
  const withMoves = fieldsOf(table).filter(hasMoves).map((field) => field.key);
  const has = withMoves.length ? `${table.key} has ${withMoves.join(", ")}` : `${table.key} has none`;
  if (node.moves === true) {
    if (!withMoves.length) refuse(`${at}.moves`, `is the choice field whose moves each record offers, and ${has}: give a choice field its moves with field_checks first.`);
  } else if (typeof node.moves !== "string") {
    refuse(`${at}.moves`, `is the choice field whose moves each record offers, such as "stage", or true for its table's first: ${has}.`);
  } else {
    const named = fieldsOf(table).find((field) => field.key === node.moves);
    // An unknown field: the names check says which it may be.
    if (named && !hasMoves(named)) refuse(`${at}.moves`, `is the choice field whose moves each record offers: ${named.key} has no moves (give it them with field_checks), and ${has}.`);
  }
  if (isObject(node.rows)) refuse(`${at}.moves`, "a script's rows can't be moved: leave moves out, or show the table's own records.");
}

/**
 * Whether a piece offers a record the move from one value to another: where the data gate lets it go
 * (server/choiceMoves.js), from any value only where its moves go. An empty field may go anywhere unless its moves say
 * ("" or "*"); then, when the field has a default, it's offered what its default is (that and the moves from it), as
 * it reads as its default, else every value.
 */
function mayMove(field, from, to) {
  const { moves, choices, default: start } = field.options;
  const allowed = movesFrom(moves, from);
  if (from !== "" || allowed) return Boolean(allowed?.includes(to));
  const known = typeof start === "string" && (Array.isArray(choices) ? choices : []).map(String).includes(start);
  return !known || to === start || mayMove(field, start, to);
}

/**
 * A field's moves as a row's buttons, in its choices' order: each sets the field to one value, shown (`showIf`, a
 * formula of the row) on the rows whose value may move there, and only to the roles a move there is kept to. A value
 * nothing moves to has none. A move to a value with no moves out of it asks first (`confirm`): nothing moves it back.
 */
export function moveButtons(field) {
  const { moves } = field.options;
  const choices = (Array.isArray(field.options.choices) ? field.options.choices : []).map(String);
  return choices.flatMap((to) => {
    const from = ["", ...choices].filter((value) => value !== to && mayMove(field, value, to));
    if (!from.length) return [];
    const roles = Array.isArray(moves.by?.[to]) ? moves.by[to] : null;
    const label = `Move to ${to}`.length <= MOST_LABEL ? `Move to ${to}` : to.slice(0, MOST_LABEL);
    return [{
      label,
      icon: MOVE_ICON,
      do: [{ update: { record: "=row", set: { [field.key]: to } } }],
      ...(movesFrom(moves, to) ? {} : { confirm: `Move this to ${to}? It can't be moved back.` }),
      showIf: `=row.${field.key} in ${JSON.stringify(from)}${roles ? ` && me.role in ${JSON.stringify(roles)}` : ""}`
    }];
  });
}

/**
 * The most moves one record of the field offers at once: those from the one value (or an empty field) offered the
 * most. A row shows only the moves its value allows, so this, not every move, is what a bar holds.
 */
export function mostMovesAtOnce(field) {
  const { moves } = field.options;
  const choices = (Array.isArray(field.options.choices) ? field.options.choices : []).map(String);
  return Math.max(0, ...["", ...choices].map((from) => choices.filter((to) => to !== from && mayMove(field, from, to)).length));
}

/** The words of a list of values: "Doing and Done". */
const listed = (values) => (values.length > 1 ? `${values.slice(0, -1).join(", ")} and ${values.at(-1)}` : values[0]);

/**
 * The choice field a button only sets to a fixed value, and the value: its one step an update of one field to words,
 * never a formula, on a record of `tableOf(record)`, and the value its showIf shows it from (`=row.stage == "New"`), if
 * any. Null for any other button.
 */
function fixedMove(button, tableOf) {
  const steps = isObject(button) && Array.isArray(button.do) ? button.do : [];
  const update = steps.length === 1 && isObject(steps[0]?.update) ? steps[0].update : null;
  const set = isObject(update?.set) ? Object.entries(update.set) : [];
  if (set.length !== 1 || typeof set[0][1] !== "string" || set[0][1].startsWith("=")) return null;
  const field = fieldsOf(tableOf(update.record)).find((entry) => entry.key === set[0][0]);
  if (field?.type !== "choice") return null;
  const shownBy = typeof button.showIf === "string" && new RegExp(`\\brow\\.${field.key}\\b`, "u").test(button.showIf);
  const from = shownBy ? new RegExp(`\\brow\\.${field.key}\\s*==\\s*"([^"]*)"`, "u").exec(button.showIf)?.[1] : undefined;
  return { field: field.key, value: set[0][1], moves: hasMoves(field), shownBy, from };
}

/** The moves buttons shown from one value each make, as field_checks takes them: { "New": ["Doing"] }, or a sketch. */
function movesWritten(found) {
  if (found.some((move) => move.from === undefined)) return '{ "<from>": ["<to>", …] }';
  const moves = new Map();
  for (const move of found) moves.set(move.from, [...(moves.get(move.from) || []), move.value]);
  return `{ ${[...moves].map(([from, to]) => `${JSON.stringify(from)}: ${JSON.stringify(to)}`).join(", ").replaceAll('","', '", "')} }`;
}

/**
 * The Builder's buttons that set a choice field to fixed values, button by button, each refused where they sit (a
 * list's ⋮ menu, cards' buttons, a table's row actions, a record page's actions, a bar's or a row's buttons): two or
 * more on one part setting the same field with moves are those moves written out by hand, which a records piece offers
 * itself; on a field without moves, two or more each shown by its value (their showIf) are the moves it should have.
 * @param {string} base the screen's path
 * @param {object} screen by names
 * @param {{ tableNamed: (key: unknown) => object | null, report: (path: string, message: string) => void }} parts
 */
export function refuseMovePairs(base, screen, { tableNamed, report }) {
  const query = (reference) => screen?.data?.[/^=data\.(\w+)$/u.exec(String(reference || ""))?.[1]];
  const group = (at, buttons, rowTable) => {
    const tableOf = (record) => (record === "=row" ? rowTable : tableNamed(query(record)?.record));
    const found = new Map();
    for (const button of Array.isArray(buttons) ? buttons : []) {
      const move = fixedMove(button, tableOf);
      if (move && (move.moves || move.shownBy)) found.set(move.field, [...(found.get(move.field) || []), move]);
    }
    for (const [key, moves] of found) {
      if (moves.length < 2) continue;
      const values = listed(moves.map((move) => move.value));
      if (moves[0].moves) {
        report(at, `sets ${key} to ${values} button by button, and ${key} has moves: let a records piece offer them, with "moves": "${key}" (a list's ⋮ menu, cards' buttons, a record page's top bar), never buttons with showIf.`);
      } else {
        report(at, `sets ${key} to ${values} button by button, each shown by ${key}'s value: those are ${key}'s moves. Give ${key} its moves with field_checks ("moves": ${movesWritten(moves)}), then let a records piece offer them, with "moves": "${key}", never buttons with showIf.`);
      }
    }
  };
  const walk = (path, list) => {
    const parts = Array.isArray(list) ? list : [];
    // Buttons side by side (a bar's actions, a row of buttons), each on the record its update names.
    group(path, parts.filter((part) => part?.type === "button"), null);
    parts.forEach((node, index) => walkPart(`${path}[${index}]`, node));
  };
  const walkPart = (at, node) => {
    if (!isObject(node)) return;
    const rowTable = ["records", "record"].includes(node.type) ? tableNamed(node.from) : tableNamed(query(node.rows)?.from);
    if (isObject(node.trailing)) group(`${at}.trailing.menu`, node.trailing.menu, rowTable);
    if (["cards", "records", "record"].includes(node.type)) group(`${at}.actions`, node.actions, rowTable);
    group(`${at}.rowActions`, node.rowActions, rowTable);
    walk(`${at}.content`, node.content);
    (Array.isArray(node.tabs) ? node.tabs : []).forEach((tab, tabIndex) => walk(`${at}.tabs[${tabIndex}].content`, tab?.content));
  };
  walk(`${base}.content`, screen?.content);
}
