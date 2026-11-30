import { FIELD_REFERENCE, celSchema, evaluateFormula, formulaRecord, isFormula, plainValue, progressPercent, refersToRemovedField, showValue } from "../shared/formulas.js";
import { withNamedFormulas } from "../shared/index.js";
import { rowStepPlaces } from "../shared/listParts.js";
import { isBoard } from "../shared/boards.js";
import { barPlaces } from "../shared/screenShape.js";
import { GateError } from "./validate.js";

// Trying a draft (D-71). The Builder can't see a screen, so it runs one as a person's preview runs
// it, on the draft's practice copy: every query of the screen, then each part as a person would see
// it (texts, tables' first rows, forms, totals, buttons), with any formula that fails. It can press
// a button or submit a form with values first, and reads back what that saved or changed there,
// what would have left the app, and the screen it ended on. The person's preview shows the same
// practice copy; Reset there clears what was tried.
const ROWS_SHOWN = 5;
const GROUPS_SHOWN = 8;
const DATA_REFERENCE = /^=data\.(\w+)$/u;
const STATE_TYPES = new Set(["string", "double", "bool"]);

/** What a list's or chips' place is called when the Builder presses it (D-167). */
function placeLabel(node, place) {
  if (place === "onOpen") return "(open an item)";
  if (place === "leading/checkbox/do") return "(tick)";
  if (place === "leading/checkbox/undo") return "(untick)";
  if (place === "trailing/button/do") return node.trailing.button.label;
  if (place.startsWith("trailing/menu/")) return node.trailing.menu[Number(place.split("/")[2])]?.label;
  if (place === "swipe/do") return node.swipe.label;
  if (place === "swipe/undo") return `${node.swipe.label} (Undo)`;
  return "(chip)";
}

/** The part whose rows a press at `path` runs on (a table, list, chips or board), as the runtime finds it, or null. */
function rowsPartAt(screen, path) {
  let node = screen;
  let part = null;
  for (const step of String(path || "").split("/").filter(Boolean)) {
    if (node === null || typeof node !== "object") break;
    if (["table", "list", "chips"].includes(node.type) || isBoard(node)) part = node;
    node = Array.isArray(node) ? node[Number(step)] : node[step];
  }
  return part;
}

/**
 * Trying drafts (see above).
 * @param {object} dependencies
 * @param {import("./types.js").AppStore} dependencies.apps
 * @param {import("./types.js").AppRuntime} dependencies.runtime
 * @param {import("./types.js").Scripts} dependencies.scripts the app's formula functions
 */
export function createTrial({ apps, runtime, scripts }) {
  /**
   * Every button of a screen a person can press, with where it sits (the runtime's path), whether
   * it needs a row, and its label as written.
   */
  function buttonsOf(screen) {
    const found = [];
    const walk = (nodes, at, inRow = false) => {
      (Array.isArray(nodes) ? nodes : []).forEach((node, index) => {
        if (!node || typeof node !== "object") return;
        const path = `${at}/${index}`;
        if (node.type === "button" || node.type === "fab") found.push({ label: node.label, press: `${path}/do`, row: inRow });
        // A list's item and its controls, and a chip (D-167), each on a row.
        for (const [place] of rowStepPlaces(node)) found.push({ label: placeLabel(node, place), press: `${path}/${place}`, row: true });
        if (node.type === "form") (node.buttons || []).forEach((button, place) => found.push({ label: button?.label, press: `${path}/buttons/${place}/do`, form: true }));
        // A quick-add box's Enter (D-165): pressed with what's typed.
        if (node.type === "input" && node.onEnter) found.push({ label: `${node.label || "(quick add)"} (Enter)`, press: `${path}/onEnter`, typed: true });
        if (node.type === "table") {
          if (node.onRowClick) found.push({ label: "(row click)", press: `${path}/onRowClick`, row: true });
          // A row's swipe and its Undo (D-165).
          if (node.swipe?.do) found.push({ label: node.swipe.label, press: `${path}/swipe/do`, row: true });
          if (node.swipe?.undo) found.push({ label: `${node.swipe.label} (Undo)`, press: `${path}/swipe/undo`, row: true });
          walk(node.rowActions, `${path}/rowActions`, true);
        }
        if (node.type === "tabs") (node.tabs || []).forEach((tab, place) => walk(tab?.content, `${path}/tabs/${place}/content`, inRow));
        walk(node.content, `${path}/content`, inRow);
      });
    };
    walk(screen.content, "content");
    return found;
  }

  /** The button `press` names: its path, or its label (one button with it on the screen). */
  function buttonNamed(screen, press) {
    const buttons = buttonsOf(screen);
    const byPath = buttons.find((button) => button.press === press);
    if (byPath) return byPath;
    const named = buttons.filter((button) => String(button.label ?? "").trim().toLowerCase() === String(press).trim().toLowerCase());
    if (named.length === 1) return named[0];
    const list = buttons.map((button) => `"${button.label}" (${button.press})`).join(", ") || "none";
    throw new GateError(404, named.length
      ? `More than one button is labelled "${press}"; give its press path instead. Buttons: ${list}.`
      : `No button "${press}" on this screen. Buttons: ${list}.`, { code: "apps_button_not_found" });
  }

  /** What a press saved or changed in the practice copy, by table and field names. */
  function savedByName(tables, changes) {
    const tableOf = (id) => tables.find((table) => table.id === id);
    return changes.map(({ table: tableId, id, action, changes: values }) => {
      const table = tableOf(tableId);
      const named = Object.fromEntries(Object.entries(values || {}).map(([fieldId, change]) => {
        const field = table?.fields.find((entry) => entry.id === fieldId);
        return [field?.key ?? fieldId, action === "create" ? change[1] : change];
      }));
      const entry = { table: table?.key ?? tableId, id, action: action === "obsolete" ? "markObsolete" : action };
      if (action === "create") entry.values = named;
      if (action === "update") entry.changed = named;
      return entry;
    });
  }

  /**
   * A screen as a person would see it (see above): its parts, with the first rows of each table
   * and group of each total, and the queries and formulas that failed.
   */
  async function outline(ctx, slug, loaded, screenKey, params, state) {
    const screen = loaded.definition.screens[screenKey];
    const tables = loaded.tables.filter((table) => !table.obsolete);
    const tableNamed = (name) => tables.find((table) => table.key === name);
    const queryTable = (name) => tableNamed(screen.data?.[name]?.record || screen.data?.[name]?.from);
    // A draft is tried with its own functions (D-139).
    const drafted = await scripts.functionsFor(loaded.app.id, ctx.options, { draft: true });
    const functions = withNamedFormulas(loaded.definition.formulas, drafted);
    const stateTypes = Object.fromEntries(Object.entries(screen.state || {}).map(([name, def]) => [name, STATE_TYPES.has(def.type) ? def.type : "string"]));
    const stateValues = Object.fromEntries(Object.entries(stateTypes).map(([name, type]) => [
      name,
      state?.[name] ?? screen.state[name].default ?? (type === "double" ? 0 : type === "bool" ? false : "")
    ]));
    const paramValues = Object.fromEntries(Object.keys(screen.params || {}).map((name) => [name, String(params?.[name] ?? "")]));

    const data = {};
    const queryErrors = [];
    for (const name of Object.keys(screen.data || {})) {
      try {
        const result = await runtime.query(ctx, { slug, version: "draft", screen: screenKey, query: name, state: stateValues, params: paramValues, loaded });
        if (result.needsAttention) queryErrors.push({ query: name, error: "A table or field it uses doesn't exist." });
        data[name] = result;
      } catch (error) {
        if (!(error?.statusCode < 500)) throw error;
        queryErrors.push({ query: name, error: error.message });
        data[name] = {};
      }
    }

    const variables = { state: stateTypes, params: Object.fromEntries(Object.keys(paramValues).map((name) => [name, "string"])), data: {} };
    const values = { state: stateValues, params: paramValues, data: {} };
    for (const [name, query] of Object.entries(screen.data || {})) {
      const table = queryTable(name);
      variables.data[name] = query.script ? "dyn" : query.record && table ? celSchema(table) : "list";
      const result = data[name];
      values.data[name] = query.script
        ? (result.records ?? result.record ?? null)
        : query.record
          ? formulaRecord(table, result.record)
          // A totals query's groups, as the browser's formulas read them (D-145: a person's own totals).
          : query.groupBy
            ? result.totals || []
            : (result.records || []).map((record) => formulaRecord(table, record));
    }

    const formulaErrors = [];
    const evaluate = (setting, at, scope = {}) => {
      if (!isFormula(setting)) return setting;
      if (refersToRemovedField(setting)) return undefined;
      try {
        return plainValue(evaluateFormula({ ...variables, ...scope.variables }, setting, { ...values, ...scope.values }, functions));
      } catch (error) {
        if (!formulaErrors.some((entry) => entry.at === at)) formulaErrors.push({ at, formula: setting, error: String(error?.message || error).split("\n")[0] });
        return undefined;
      }
    };
    // A plain field reference is shown by the field's type (dates, money, links, yes/no), as screens show it.
    const shown = (setting, at, scope = {}, record = null, table = null) => {
      const match = FIELD_REFERENCE.exec(String(setting || ""));
      const field = match && record && table ? table.fields.find((entry) => entry.key === match[1]) : null;
      if (field) return showValue(field, record[field.key]);
      const result = evaluate(setting, at, scope);
      return result === undefined || result === null || result === "" ? "—" : typeof result === "object" ? JSON.stringify(result) : String(result);
    };
    const rowScope = (table, record) => (table
      ? { variables: { row: celSchema(table) }, values: { row: formulaRecord(table, record) } }
      : { variables: { row: "map" }, values: { row: record || {} } });
    const queryOf = (reference) => DATA_REFERENCE.exec(String(reference || ""))?.[1];

    const describe = (nodes, at, scope = {}) => {
      const parts = [];
      (Array.isArray(nodes) ? nodes : []).forEach((node, index) => {
        if (!node || typeof node !== "object") return;
        const path = `${at}/${index}`;
        const part = describePart(node, path, scope);
        if (!part) return;
        if (node.showIf !== undefined && evaluate(node.showIf, `${path}/showIf`, scope) !== true) part.hidden = true;
        parts.push(...(Array.isArray(part) ? part : [part]));
      });
      return parts;
    };

    const describePart = (node, path, scope) => {
      switch (node.type) {
        case "row":
        case "grid":
          return describe(node.content, `${path}/content`, scope);
        case "text": {
          const source = /^=data\.(\w+)\.\w+$/u.exec(String(node.value || ""));
          const record = source ? data[source[1]]?.record : null;
          return { text: shown(node.value, `${path}/value`, scope, record, source ? queryTable(source[1]) : null) };
        }
        case "chip":
          return { chip: shown(node.value, `${path}/value`, scope) };
        case "field":
          return { field: shown(node.label, `${path}/label`, scope), value: shown(node.value, `${path}/value`, scope) };
        case "button":
          return {
            button: shown(node.label, `${path}/label`, scope),
            press: `${path}/do`,
            ...(evaluate(node.disabled, `${path}/disabled`, scope) === true ? { disabled: true } : {})
          };
        case "input":
          return { input: shown(node.label, `${path}/label`, scope), ...(node.bind ? { bind: node.bind } : {}), ...(node.onEnter ? { enter: `${path}/onEnter` } : {}) };
        case "table": {
          const name = queryOf(node.rows);
          const table = queryTable(name);
          const result = data[name] || {};
          const records = Array.isArray(result.records) ? result.records : [];
          const columns = (node.columns || []).filter((column) => !refersToRemovedField(column?.value));
          const rows = records.slice(0, ROWS_SHOWN).map((record, place) => ({
            id: record?.id ?? null,
            cells: columns.map((column, columnIndex) => shown(column.value, `${path}/columns/${columnIndex}/value`, rowScope(table, record), record, table)),
            ...(place === 0 && node.rowActions ? { buttons: describe(node.rowActions, `${path}/rowActions`, rowScope(table, record)) } : {})
          }));
          return {
            table: name,
            columns: columns.map((column) => column.label),
            rows,
            total: result.total ?? records.length,
            ...(node.onRowClick ? { rowClick: `${path}/onRowClick` } : {}),
            ...(node.swipe?.do ? { swipe: `${path}/swipe/do` } : {}),
            ...(node.swipe?.undo ? { undo: `${path}/swipe/undo` } : {})
          };
        }
        case "list":
        case "chips": {
          // A list's first items, each line as shown, and what can be pressed on them (D-167).
          const name = queryOf(node.rows);
          const table = queryTable(name);
          const result = data[name] || {};
          const records = Array.isArray(result.records) ? result.records : [];
          const lines = node.type === "chips" ? ["label"] : ["overline", "title", "supporting"];
          const items = records.slice(0, ROWS_SHOWN).map((record) => {
            const scope = rowScope(table, record);
            const item = { id: record?.id ?? null };
            for (const key of lines) if (node[key] !== undefined) item[key] = shown(node[key], `${path}/${key}`, scope, record, table);
            if (node.type === "chips") item.selected = evaluate(node.selected, `${path}/selected`, scope) === true;
            if (node.leading?.checkbox) item.checked = evaluate(node.leading.checkbox.checked, `${path}/leading/checkbox/checked`, scope) === true;
            if (node.trailing?.text !== undefined) item.trailing = shown(node.trailing.text, `${path}/trailing/text`, scope, record, table);
            return item;
          });
          return {
            [node.type]: name,
            items,
            total: result.total ?? records.length,
            ...(records.length ? {} : { empty: node.empty || "Nothing here yet." }),
            presses: rowStepPlaces(node).map(([place]) => ({ label: placeLabel(node, place), press: `${path}/${place}` }))
          };
        }
        case "fab":
          return { fab: shown(node.label, `${path}/label`, scope), press: `${path}/do` };
        case "form": {
          const table = node.table ? tableNamed(node.table) : queryTable(queryOf(node.record));
          const record = node.record ? data[queryOf(node.record)]?.record ?? null : null;
          const fields = (node.fields || []).map((entry) => (typeof entry === "string" ? entry : entry?.field)).filter(Boolean);
          const formScope = {
            variables: { form: { ...(table ? celSchema(table) : {}), valid: "bool", changed: "bool", values: "map" } },
            values: { form: { ...formulaRecord(table, record), valid: true, changed: false, values: {} } }
          };
          const shownValues = record && table
            ? Object.fromEntries(fields.map((key) => [key, showValue(table.fields.find((field) => field.key === key), record[key])]))
            : null;
          return {
            form: node.table ? `new ${node.table}` : `edit ${table?.key ?? "?"}${record ? ` ${record.id}` : " (no record)"}`,
            fields,
            ...(shownValues ? { values: shownValues } : {}),
            buttons: describe(node.buttons, `${path}/buttons`, { ...scope, ...formScope })
          };
        }
        case "totals":
        case "chart": {
          const name = queryOf(node.rows);
          const query = screen.data?.[name] || {};
          const table = queryTable(name);
          const result = data[name] || {};
          const groupField = table?.fields.find((field) => field.key === query.groupBy);
          const measureField = table?.fields.find((field) => field.key === (query.sum || query.avg));
          const groups = Array.isArray(result.totals) ? result.totals : Array.isArray(result.records) ? result.records : [];
          const text = (item) => (measureField && node.measure !== "count" ? showValue(measureField, item.total) : String(item.count ?? item.value ?? ""));
          return {
            [node.type]: shown(node.label, `${path}/label`, scope),
            groups: groups.slice(0, GROUPS_SHOWN).map((item) => ({
              label: item.label ?? (item.key === null || item.key === undefined || item.key === "" ? "(none)" : showValue(groupField, item.key)),
              value: text(item)
            })),
            ...(groups.length > GROUPS_SHOWN ? { moreGroups: groups.length - GROUPS_SHOWN } : {}),
            ...(result.grandTotal ? { grandTotal: text(result.grandTotal) } : {})
          };
        }
        case "progress":
          return {
            progress: shown(node.label, `${path}/label`, scope),
            percent: progressPercent(evaluate(node.value, `${path}/value`, scope), node.max === undefined ? 100 : evaluate(node.max, `${path}/max`, scope))
          };
        case "tabs":
          return { tabs: (node.tabs || []).map((tab, place) => ({ title: tab?.title, parts: describe(tab?.content, `${path}/tabs/${place}/content`, scope) })) };
        case "dialog":
          return { dialog: node.key, title: shown(node.title, `${path}/title`, scope), parts: describe(node.content, `${path}/content`, scope) };
        case "view":
          return { view: node.view ?? node.screen ?? null };
        // The platform's layouts (D-170): where the frame draws a screen's supporting pane and its bar's actions, which
        // the Builder can't see; each action is pressed by its label, as any button.
        case "supporting":
          return {
            supporting: node.label === undefined ? "" : shown(node.label, `${path}/label`, scope),
            where: "beside the screen on a wide window, under it on a phone",
            parts: describe(node.content, `${path}/content`, scope)
          };
        case "actions":
          return {
            actions: "in the top bar",
            parts: barPlaces(node.content).map(({ button, index, place }) => ({
              ...describePart(button, `${path}/content/${index}`, scope),
              in: place === "icon" ? "the bar, as an icon" : "the bar's ⋮ menu"
            }))
          };
        default:
          return null;
      }
    };

    return {
      screen: screenKey,
      ...(Object.keys(paramValues).length ? { params: paramValues } : {}),
      parts: describe(screen.content, "content"),
      ...(queryErrors.length ? { queryErrors } : {}),
      ...(formulaErrors.length ? { formulaErrors } : {})
    };
  }

  /**
   * The row a press on a script's rows runs on (D-166): the browser sends such a row whole, so the Builder names it by its
   * `id` among the script's rows as the screen reads them now, or by its place (1 for the first). A table's row is its
   * record's id, as given.
   */
  async function scriptRow(ctx, slug, loaded, screenKey, path, row, state, params) {
    const name = DATA_REFERENCE.exec(String(rowsPartAt(loaded.definition.screens[screenKey], path)?.rows || ""))?.[1];
    if (!name || !loaded.definition.screens[screenKey].data?.[name]?.script) return row;
    const { records = [] } = await runtime.query(ctx, { slug, version: "draft", screen: screenKey, query: name, state, params, loaded });
    const rows = Array.isArray(records) ? records : [];
    const place = /^[1-9]\d*$/u.test(String(row ?? "")) ? Number(row) : null;
    const byId = rows.find((entry) => entry?.id !== undefined && entry?.id !== null && String(entry.id) === String(row));
    const found = byId ?? (place ? rows[place - 1] : undefined);
    if (found && typeof found === "object") return found;
    throw new GateError(400, `No row ${row ?? ""} in ${name}'s rows: give a row's id, or its place among them (1 for the first of ${rows.length}).`, {
      code: "apps_try_row_missing",
      params: { query: name }
    });
  }

  /**
   * Tries a screen of an app's draft on its practice copy: presses `press` (a button's label or
   * path) first when given, with the form's `values` (by field name) or the table `row` it needs,
   * then shows the screen it ended on.
   * @param {object} ctx the data gate's ctx of whoever tries it (the Builder)
   */
  async function tryScreen(ctx, { slug, screen: screenKey, params = {}, state = {}, press = null, values = {}, row = null, typed = "" }) {
    const loaded = await apps.get(slug, { version: "draft", botNames: false }, ctx.options);
    if (!loaded.version?.draft) {
      throw new GateError(409, "This app has no draft to try: save one with app_save_draft first.", { code: "apps_draft_missing" });
    }
    const screens = loaded.definition?.screens || {};
    let key = screenKey || loaded.definition?.home;
    if (!screens[key]) {
      throw new GateError(404, `No screen "${key}". Screens: ${Object.keys(screens).join(", ")}.`, { code: "apps_screen_not_found" });
    }
    let shownParams = params;
    let shownState = state;
    let pressed = null;
    if (press) {
      const button = buttonNamed(screens[key], press);
      try {
        const pressedRow = button.row ? await scriptRow(ctx, slug, loaded, key, button.press, row, state, params) : row;
        const result = await runtime.action(ctx, { slug, version: "draft", screen: key, path: button.press, row: pressedRow, values, typed, state, params, loaded });
        const practice = result.practice || { changes: [], wouldSend: [], simulated: [] };
        pressed = {
          button: button.label ?? button.press,
          ok: true,
          saved: savedByName(loaded.tables, practice.changes),
          ...(result.effects.length ? { effects: result.effects } : {}),
          ...(practice.wouldSend.length ? { wouldSend: practice.wouldSend } : {}),
          ...(practice.simulated.length ? { simulated: practice.simulated } : {})
        };
        const go = result.effects.findLast((effect) => effect.go)?.go;
        if (go && screens[go.screen]) {
          key = go.screen;
          shownParams = go.params || {};
          shownState = {};
        }
      } catch (error) {
        if (!(error?.statusCode < 500)) throw error;
        pressed = { button: button.label ?? button.press, ok: false, error: error.message };
      }
    }
    return { ...(pressed ? { pressed } : {}), shown: await outline(ctx, slug, loaded, key, shownParams, shownState) };
  }

  return Object.freeze({
    tryScreen
  });
}
