// A table the person may only read (a private table, D-138: its `canChange` false) offers them no change: its screens
// hide every control whose steps would add, change, remove or bring back its records (a button, the FAB, a quick-add box,
// a box saving one stored value, a form's buttons, a list's tick, trailing button, switch, menu items and swipe, a
// table's row buttons), and a button opening a dialog that changes them; a board, calendar or timeline of it doesn't
// move its cards; a form on one of its records shows its values without letting them change. The server refuses such a
// change anyway (403 `apps_table_private`): this only keeps the screen from offering what can't be done. Parts keep
// their places, hidden with `showIf`, since the server finds a part's steps by their place in the screen. Pure, for
// AppFrame.
import { dialogRows, openedDialog } from "@local/apps/shared";

const WRITES = ["create", "update", "markObsolete", "restore"];
const HIDDEN = "=false";
const QUERY = /^=data\.(\w+)/u;

/**
 * The app's definition with what the person can't change hidden, given its tables (each with `canChange`); the same
 * definition when they may change every table.
 * @param {any} definition the running definition (records pieces expanded)
 * @param {Array<{ key: string, canChange?: boolean }>} tables
 */
export function forWhatTheyMayChange(definition, tables) {
  const readOnly = new Set((tables || []).filter((table) => table.canChange === false).map((table) => table.key));
  if (!readOnly.size || !definition?.screens) return definition;
  const screens = Object.fromEntries(Object.entries(definition.screens).map(([key, screen]) => [key, screenFor(structuredClone(screen), readOnly)]));
  return { ...definition, screens };
}

function screenFor(screen, readOnly) {
  const tableOfQuery = (name) => screen.data?.[name]?.from || screen.data?.[name]?.record || null;
  const tableOf = (reference, rowTable) => {
    const text = String(reference ?? "");
    if (text === "=row" || text.startsWith("=row.")) return rowTable;
    const query = QUERY.exec(text);
    return query ? tableOfQuery(query[1]) : null;
  };
  const dialogs = new Map();
  const collect = (nodes) => (nodes || []).forEach((node) => {
    if (node?.type === "dialog") dialogs.set(node.key, node);
    collect(node?.content);
    (node?.tabs || []).forEach((tab) => collect(tab.content));
  });
  collect(screen.content);
  // A dialog opened with its row (D-334): "=row" in it is a record of the rows its opener's steps are on.
  const rowDialogs = dialogRows(screen);
  const dialogRowTable = (key) => (rowDialogs.has(key) ? tableOfQuery(rowDialogs.get(key)) : null);

  /** Whether steps would change a read-only table's records, an `if`'s and an opened dialog's included. */
  const writes = (steps, rowTable, seen = new Set()) => (steps || []).some((step) => {
    const [kind] = Object.keys(step || {});
    if (WRITES.includes(kind)) return readOnly.has(kind === "create" ? step.create.table : tableOf(step[kind]?.record, rowTable));
    if (kind === "if") return writes(step.if?.then, rowTable, seen) || writes(step.if?.else, rowTable, seen);
    const key = kind === "openDialog" ? openedDialog(step.openDialog) : null;
    if (key !== null && !seen.has(key)) {
      seen.add(key);
      return dialogWrites(dialogs.get(key), seen, dialogRowTable(key));
    }
    return false;
  });
  const formTable = (form) => form.table || tableOf(form.record, null);
  const dialogWrites = (dialog, seen, rowTable) => {
    let found = false;
    const look = (nodes) => (nodes || []).forEach((node) => {
      if (!node || found) return;
      if (node.type === "form" && readOnly.has(formTable(node))) found = true;
      else if ((node.type === "button" || node.type === "fab") && writes(node.do, rowTable, seen)) found = true;
      look(node.content);
    });
    look(dialog?.content);
    return found;
  };

  const walk = (nodes, rowTable = null) => (nodes || []).forEach((node) => {
    if (!node || typeof node !== "object") return;
    if ((node.type === "button" || node.type === "fab") && writes(node.do, rowTable)) node.showIf = HIDDEN;
    if (node.type === "input" && writes([...(node.onEnter || []), ...(node.onSave || [])], rowTable)) node.showIf = HIDDEN;
    if (node.type === "form" && readOnly.has(formTable(node))) {
      if (node.table) node.showIf = HIDDEN;
      else node.readOnly = true;
      (node.buttons || []).forEach((button) => { button.showIf = HIDDEN; });
    }
    if (node.type === "list") {
      const rows = tableOf(node.rows, null);
      if (node.leading?.checkbox && writes([...(node.leading.checkbox.do || []), ...(node.leading.checkbox.undo || [])], rows)) delete node.leading.checkbox;
      if (node.leading && !Object.keys(node.leading).length) delete node.leading;
      if (node.trailing?.button && writes(node.trailing.button.do, rows)) delete node.trailing.button;
      if (node.trailing?.switch && writes([...(node.trailing.switch.do || []), ...(node.trailing.switch.undo || [])], rows)) delete node.trailing.switch;
      if (node.trailing && !Object.keys(node.trailing).length) delete node.trailing;
      (node.trailing?.menu || []).forEach((item) => { if (writes(item.do, rows)) item.hidden = true; });
      if (node.swipe && writes(node.swipe.do, rows)) delete node.swipe;
    }
    if (node.type === "table") {
      const rows = tableOf(node.rows, null);
      (node.rowActions || []).forEach((action) => { if (writes(action.do, rows)) action.showIf = HIDDEN; });
      if (node.swipe && writes(node.swipe.do, rows)) delete node.swipe;
    }
    if (["board", "calendar", "timeline"].includes(node.type) && readOnly.has(tableOf(node.rows, null))) node.move = false;
    walk(node.content, node.type === "dialog" ? (dialogRowTable(node.key) ?? rowTable) : rowTable);
    (node.tabs || []).forEach((tab) => walk(tab.content, rowTable));
  });
  walk(screen.content);
  return screen;
}
