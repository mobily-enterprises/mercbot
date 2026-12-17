import { FIELD_REFERENCE, celSchema, evaluateFormula, formulaRecord, isFileField, isFormula, plainValue, progressPercent, refersToRemovedField, showValue } from "../shared/formulas.js";
import { withNamedFormulas } from "../shared/index.js";
import { DATA_REFERENCE, formFieldKey } from "../shared/definitions.js";
import { SHOWN_RECORDS, fromScript, pickedAnswer, rowStepPlaces } from "../shared/listParts.js";
import { buttonsOf, listNames, onList, placeLabel } from "../shared/presses.js";
import { expandLines } from "../shared/lines.js";
import { isBoard } from "../shared/boards.js";
import { barPlaces } from "../shared/screenShape.js";
import { sameValue, setsOf } from "../shared/appTests.js";
import { GateError } from "./validate.js";
import { phoneView } from "./phoneView.js";
import { stateHolds, stateStart, stateType, wordsOf } from "../shared/screenState.js";

// Trying a draft (D-71). The Builder can't see a screen, so it runs one as a person's preview runs
// it, on the draft's practice copy: every query of the screen, then each part as a person would see
// it (texts, tables' first rows, forms, totals, buttons), with any formula that fails. It can press
// a button or submit a form with values first, and reads back what that saved or changed there,
// what would have left the app, and the screen it ended on. The person's preview shows the same
// practice copy; Reset there clears what was tried.
const ROWS_SHOWN = 5;
const GROUPS_SHOWN = 8;
/** Whether a part's value has nothing in it, as a screen's grid reads it to leave out an optional row (AppNode.vue). */
const emptyValue = (raw) => raw === undefined || raw === null || raw === "" || (Array.isArray(raw) && !raw.length) ||
  (typeof raw === "object" && !Array.isArray(raw) && !raw.name && !raw.path && !Object.keys(raw).length);

/** The part whose rows a press at `path` runs on (a table, list, chips or board), as the runtime finds it, or null. */
function rowsPartAt(screen, path) {
  let node = screen;
  let part = null;
  for (const step of String(path || "").split("/").filter(Boolean)) {
    if (node === null || typeof node !== "object") break;
    if (["table", "list", "chips", ...SHOWN_RECORDS].includes(node.type) || isBoard(node)) part = node;
    node = Array.isArray(node) ? node[Number(step)] : node[step];
  }
  return part;
}

/** Whether the button at `path` (its press) or a part it sits in has a showIf, so whether it's on the screen depends on it. */
function shownOnlyIf(screen, path) {
  let node = screen;
  for (const step of String(path || "").split("/").filter(Boolean)) {
    node = Array.isArray(node) ? node[Number(step)] : node?.[step];
    if (node && typeof node === "object" && !Array.isArray(node) && node.showIf !== undefined) return true;
  }
  return false;
}

/** Whether the part pressed at `press` is hidden in a screen's outline (it, or a part it sits in): null when it isn't there. */
function hiddenIn(value, press, hidden = false) {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = hiddenIn(entry, press, hidden);
      if (found !== null) return found;
    }
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const here = hidden || value.hidden === true;
  if (value.press === press) return here;
  return hiddenIn(Object.values(value), press, here);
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
   * The button `press` names: its path, or its label (one button with it on the screen), on the list `list` names by its
   * query, its heading or its tab's title when given (presses.js listNames).
   */
  function buttonNamed(screen, press, list = null) {
    const all = buttonsOf(screen);
    const buttons = onList(screen, all, list);
    if (list !== null && !buttons.length) {
      const lists = [...new Set(all.flatMap((button) => listNames(screen, button.press)))].map((name) => `"${name}"`).join(", ") || "none";
      throw new GateError(404, `No list "${list}" with a button to press on this screen. Its lists, by their query, heading or tab: ${lists}.`, { code: "apps_list_not_found" });
    }
    const byPath = buttons.find((button) => button.press === press);
    if (byPath) return byPath;
    const named = buttons.filter((button) => String(button.label ?? "").trim().toLowerCase() === String(press).trim().toLowerCase());
    if (named.length === 1) return named[0];
    const shown = buttons.map((button) => `"${button.label}" (${button.press})`).join(", ") || "none";
    const where = list === null ? "this screen" : `the list "${list}"`;
    throw new GateError(404, named.length
      ? `More than one button is labelled "${press}"; give its press path instead. Buttons: ${shown}.`
      : `No button "${press}" on ${where}. Buttons: ${shown}.`, { code: "apps_button_not_found" });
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
    const { functions } = loaded;
    const stateTypes = Object.fromEntries(Object.entries(screen.state || {}).map(([name, def]) => [name, stateType(def)]));
    // As the runtime takes them from the browser: a value of another type (text for a list) starts afresh.
    const stateValues = Object.fromEntries(
      Object.entries(screen.state || {}).map(([name, def]) => [name, stateHolds(def, state?.[name]) ? state[name] : stateStart(def)])
    );
    const paramValues = Object.fromEntries(Object.keys(screen.params || {}).map((name) => [name, String(params?.[name] ?? "")]));

    const data = {};
    const queryErrors = [];
    // A list picked from another query's script (`of`) is taken from that query's answer, as the browser takes it.
    const picks = Object.entries(screen.data || {}).filter(([, query]) => query?.of !== undefined && query.script === undefined);
    for (const name of Object.keys(screen.data || {}).filter((key) => !picks.some(([picked]) => picked === key))) {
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
    for (const [name, query] of picks) {
      const source = data[query.of];
      if (source?.record && typeof screen.data[query.of]?.script === "string") {
        data[name] = pickedAnswer(source.record, query.pick);
      } else {
        queryErrors.push({ query: name, error: "The query it picks from doesn't run a script, or didn't answer." });
        data[name] = { records: [] };
      }
    }

    const variables = { state: stateTypes, params: Object.fromEntries(Object.keys(paramValues).map((name) => [name, "string"])), data: {} };
    const values = { state: stateValues, params: paramValues, data: {} };
    for (const [name, query] of Object.entries(screen.data || {})) {
      const table = queryTable(name);
      variables.data[name] = fromScript(query) ? "dyn" : query.record && table ? celSchema(table) : "list";
      const result = data[name];
      values.data[name] = fromScript(query)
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
      if (Array.isArray(result) && result.every((item) => typeof item === "string")) return result.length ? wordsOf(result) : "—"; // a list screen value, as words
      return result === undefined || result === null || result === "" ? "—" : typeof result === "object" ? JSON.stringify(result) : String(result);
    };
    /** The record and table a "=data.<query>.<field>" value reads from: none for any other value. */
    const readFrom = (value) => {
      const source = /^=data\.(\w+)\.\w+$/u.exec(String(value || ""));
      return source ? { record: data[source[1]]?.record ?? null, table: queryTable(source[1]) } : { record: null, table: null };
    };
    // A record page's row, as the page shows it (AppField.vue): "=data.<query>.<field>" read from the query's record and
    // shown by the field's type (a link by its label, a date as the page writes it), a yes/no never set as No, and a row
    // with nothing in it as "Not set"; any other value as it works out.
    const fieldShown = (node, at, scope) => {
      const { record, table } = readFrom(node.value);
      const key = FIELD_REFERENCE.exec(String(node.value || ""))?.[1];
      const field = record && table && key ? table.fields.find((entry) => entry.key === key) : null;
      if (field?.type === "yesno") return record[field.key] === true ? "Yes" : "No";
      const stored = field ? record[field.key] : evaluate(node.value, at, scope);
      if (stored === undefined || stored === null || stored === "" || (Array.isArray(stored) && !stored.length) || (isFileField(field) && !stored?.name && !stored?.path)) {
        return "Not set";
      }
      return field ? showValue(field, stored) : shown(node.value, at, scope);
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
        // A hidden row or grid hides every part in it, as the screen does.
        const hidden = node.showIf !== undefined && evaluate(node.showIf, `${path}/showIf`, scope) !== true;
        for (const each of Array.isArray(part) ? part : [part]) parts.push(hidden ? { ...each, hidden: true } : each);
      });
      return parts;
    };

    const describePart = (node, path, scope) => {
      switch (node.type) {
        case "row":
          return describe(node.content, `${path}/content`, scope);
        // A grid leaves out a field marked hideEmpty with nothing in it (a record page's optional rows), as the page does
        // (AppNode.vue); the others keep their places.
        case "grid":
          return describe((Array.isArray(node.content) ? node.content : []).map((child, index) => (
            child?.type === "field" && child.hideEmpty && emptyValue(evaluate(child.value, `${path}/content/${index}/value`, scope)) ? null : child
          )), `${path}/content`, scope);
        case "text": {
          const { record, table } = readFrom(node.value);
          return { text: shown(node.value, `${path}/value`, scope, record, table) };
        }
        case "chip":
          return { chip: shown(node.value, `${path}/value`, scope) };
        // A record page's head, its one focal value and a notice (D-177), as a person reads them.
        case "header":
          return { header: shown(node.title, `${path}/title`, scope), ...(node.subtitle === undefined ? {} : { subtitle: shown(node.subtitle, `${path}/subtitle`, scope) }) };
        case "focus":
          return { focus: shown(node.value, `${path}/value`, scope), label: shown(node.label, `${path}/label`, scope) };
        case "notice":
          return { notice: shown(node.text, `${path}/text`, scope), ...(node.title === undefined ? {} : { title: shown(node.title, `${path}/title`, scope) }) };
        case "field":
          return { field: shown(node.label, `${path}/label`, scope), value: fieldShown(node, `${path}/value`, scope) };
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
        case "cards":
        case "gallery":
        case "feed":
        case "chips": {
          // A list's first items, each line as shown, and what can be pressed on them (D-167).
          const name = queryOf(node.rows);
          const table = queryTable(name);
          const result = data[name] || {};
          const records = Array.isArray(result.records) ? result.records : [];
          const lines = node.type === "chips" ? ["label"] : node.type === "feed" ? ["by", "title", "text"] : ["overline", "title", "supporting"];
          const items = records.slice(0, ROWS_SHOWN).map((record) => {
            const scope = rowScope(table, record);
            const item = { id: record?.id ?? null };
            for (const key of lines) {
              const line = node[key] === undefined ? "—" : shown(node[key], `${path}/${key}`, scope, record, table);
              if (line !== "—" || key === "title") item[key] = line; // an empty line isn't shown, as the list draws it
            }
            // The heading it sits under, as the list draws it (its groupBy).
            if (node.groupBy !== undefined) item.group = shown(node.groupBy, `${path}/groupBy`, scope, record, table);
            if (node.type === "chips") item.selected = evaluate(node.selected, `${path}/selected`, scope) === true;
            if (node.leading?.checkbox) item.checked = evaluate(node.leading.checkbox.checked, `${path}/leading/checkbox/checked`, scope) === true;
            if (node.trailing?.text !== undefined) item.trailing = shown(node.trailing.text, `${path}/trailing/text`, scope, record, table);
            if (node.trailing?.chip?.value !== undefined) item.chip = shown(node.trailing.chip.value, `${path}/trailing/chip/value`, scope, record, table);
            // A life ring's words, beside it as a person reads them (D-171).
            if (node.life?.label !== undefined) item.life = shown(node.life.label, `${path}/life/label`, scope, record, table);
            return item;
          });
          return {
            [node.type]: name,
            items,
            total: result.total ?? records.length,
            ...(records.length ? {} : { empty: node.empty || "Nothing here yet." }),
            ...(node.type === "chips" && node.menu ? { menu: node.menu } : {}),
            presses: rowStepPlaces(node).map(([place]) => ({ label: placeLabel(node, place), press: `${path}/${place}` }))
          };
        }
        case "select": {
          // A select (D-283): its name, what's picked (All for nothing) and how many choices its menu holds; the Builder
          // picks with app_try's state, as the screen keeps it.
          const name = queryOf(node.rows);
          const table = queryTable(name);
          const result = data[name] || {};
          const records = Array.isArray(result.totals) ? result.totals : Array.isArray(result.records) ? result.records : [];
          // A multiple select's list (D-283, amended 2026-12-16), or the one value picked, whole; a multiple select saved
          // before lists, its text screen value split at its commas as the screen still keeps it.
          const kept = evaluate(`=${node.bind}`, `${path}/bind`, scope);
          const text = kept === undefined || kept === null ? "" : String(kept);
          const picked = new Set(Array.isArray(kept) ? kept.map(String) : !text ? [] : node.multiple ? text.split(",") : [text]);
          const keeps = (record) => String((node.value === undefined ? (record?.id ?? record?.key) : evaluate(node.value, `${path}/value`, rowScope(table, record))) ?? "");
          const words = records.filter((record) => picked.has(keeps(record))).map((record) => shown(node.option, `${path}/option`, rowScope(table, record), record, table));
          return { select: name, label: shown(node.label, `${path}/label`, scope), picked: words.length ? words.join(", ") : "All", bind: node.bind, options: records.length, ...(node.multiple ? { multiple: true } : {}) };
        }
        case "fab":
          return { fab: shown(node.label, `${path}/label`, scope), press: `${path}/do` };
        case "form": {
          const table = node.table ? tableNamed(node.table) : queryTable(queryOf(node.record));
          const record = node.record ? data[queryOf(node.record)]?.record ?? null : null;
          const fields = (node.fields || []).map(formFieldKey).filter(Boolean);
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
        // A line items part (D-140) as it runs (lines.js): its label, and what can be pressed on it, at the paths the
        // screen as it runs gives them, so a press there is found hidden with the part it sits in.
        case "lines": {
          const grid = expandLines({ data: screen.data, content: [node] }).content[0];
          const presses = grid === node ? [] : buttonsOf({ content: [grid] }).map((button) => ({ label: button.label, press: `${path}${button.press.slice("content/0".length)}` }));
          return { lines: node.label ?? node.table ?? "", presses };
        }
        // The platform's layouts (D-170): where the frame draws a screen's supporting pane and its bar's actions, which
        // the Builder can't see; each action is pressed by its label, as any button.
        case "supporting":
          return {
            supporting: node.label === undefined ? "" : shown(node.label, `${path}/label`, scope),
            where: "beside the screen on a wide window, under it on a phone",
            parts: describe(node.content, `${path}/content`, scope)
          };
        case "actions": {
          // A button its showIf hides is hidden, as anywhere on a screen, and takes no icon's place (D-138 amended).
          const buttons = Array.isArray(node.content) ? node.content : [];
          const hidden = buttons.flatMap((button, index) => (
            button?.type === "button" && button.showIf !== undefined && evaluate(button.showIf, `${path}/content/${index}/showIf`, scope) !== true ? [index] : []
          ));
          const described = (index) => describePart(buttons[index], `${path}/content/${index}`, scope);
          return {
            actions: "in the top bar",
            parts: [
              ...barPlaces(buttons, (button, index) => !hidden.includes(index)).map(({ index, place }) => ({
                ...described(index),
                in: place === "icon" ? "the bar, as an icon" : "the bar's ⋮ menu"
              })),
              ...hidden.map((index) => ({ ...described(index), hidden: true }))
            ]
          };
        }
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
   * The row a press on rows runs on. The browser sends a script's row whole (D-166), so the Builder names it by its `id` among
   * the script's rows as the screen reads them now, or by its place (1 for the first). A table's row is its record's id, as
   * given. A saved test (D-175) names a row by what it shows, `{ "name": "Milk" }`, on any rows, so it never holds an id:
   * the first row whose values those are, among all a table's query's rows (the database narrows them to those values,
   * runtime.js rowWhere), and when none is, the query's real number of rows.
   */
  async function rowOf(ctx, slug, loaded, screenKey, path, row, state, params) {
    const running = expandLines(loaded.definition.screens[screenKey]); // a lines part's rows as the runtime reads them
    const name = DATA_REFERENCE.exec(String(rowsPartAt(running, path)?.rows || ""))?.[1];
    const query = name ? running.data?.[name] : null;
    // A script's rows, and a totals query's groups (D-198), are sent whole: there's no record to name by its id.
    const script = Boolean(fromScript(query) || query?.groupBy);
    const byValues = row !== null && typeof row === "object";
    if (!byValues && !script) return row;
    if (!name) {
      throw new GateError(400, "This press isn't on a list or table's rows, so it has no row to name.", { code: "apps_try_row_missing", params: { query: null } });
    }
    const ask = { slug, version: "draft", screen: screenKey, query: name, state, params, loaded };
    const rowsOf = ({ records = [], totals }) => (query?.groupBy && Array.isArray(totals) ? totals : Array.isArray(records) ? records : []);
    if (byValues) {
      const matches = (entry) => entry && typeof entry === "object" && Object.entries(row).every(([key, wanted]) => sameValue(entry[key], wanted));
      const narrowed = await runtime.query(ctx, script ? ask : { ...ask, testRow: row });
      const found = rowsOf(narrowed).find(matches);
      if (found) return script ? found : String(found.id);
      const all = script ? narrowed : await runtime.query(ctx, ask);
      const rows = rowsOf(all);
      const count = all.total ?? rows.length;
      const shown = rows.slice(0, 5).map((entry) => JSON.stringify(Object.fromEntries(Object.keys(row).map((key) => [key, entry?.[key] ?? null])))).join(", ");
      throw new GateError(400, `No row with ${JSON.stringify(row)} in ${name}'s rows (${count}${rows.length ? `, such as ${shown}` : ""}).`, {
        code: "apps_try_row_missing",
        params: { query: name }
      });
    }
    const rows = rowsOf(await runtime.query(ctx, ask));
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
   * Tries a screen of an app's draft on its practice copy: presses `press` (a button's label or path, on the list `list`
   * names when given) first when given, with the form's `values` (by field name) or the table `row` it needs, then shows
   * the screen it ended on.
   * @param {object} ctx the data gate's ctx of whoever tries it (the Builder)
   * @param {object} ask
   * @param {{ prepared?: object | null }} [made] the draft as prepare() answered it, by a caller trying it many times (an
   *   app's tests); never anything a bot's input names
   * @param {boolean} [made.phone] with what a 390 px phone shows of the screen (D-283, phoneView.js), for the Builder
   */
  async function tryScreen(ctx, { slug, screen: screenKey, params = {}, state = {}, press = null, list = null, values = {}, row = null, typed = "" }, { prepared = null, phone = false } = {}) {
    const loaded = prepared ?? (await prepare(ctx, await apps.get(slug, { version: "draft", botNames: false, running: true }, ctx.options)));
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
      // Pressed on the screen as it runs: a lines part's Add line, Edit, Remove, Add and Save are buttons there (lines.js).
      const running = expandLines(screens[key]);
      const button = buttonNamed(running, press, list);
      try {
        // Pressed as the screen shows it: a button its showIf hides, or the part it sits in, isn't there to press. Worked
        // out on the screen as it is before the press, only for a button a showIf can hide. A row's button is left to its
        // row's own steps: the outline shows only the first row's.
        const hidden = !button.row && shownOnlyIf(running, button.press)
          && hiddenIn((await outline(ctx, slug, loaded, key, params, state)).parts, button.press);
        if (hidden) {
          const label = button.label ?? button.press;
          throw new GateError(409, `"${label}" isn't on the screen right now (its showIf hides it), so it can't be pressed.`, { code: "apps_button_hidden" });
        }
        const pressedRow = button.row ? await rowOf(ctx, slug, loaded, key, button.press, row, state, params) : row;
        // Pressed as the screen shows it: a button its `disabled` turns off isn't pressed (runtime.js asShown).
        const result = await runtime.action(ctx, { slug, version: "draft", screen: key, path: button.press, row: pressedRow, values, typed, state, params, loaded, asShown: true });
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
        } else {
          // What the press set on the screen (a chosen chip, a record picked) is what the screen shows next.
          shownState = { ...state, ...setsOf(result.effects) };
        }
      } catch (error) {
        if (!(error?.statusCode < 500)) throw error;
        pressed = { button: button.label ?? button.press, ok: false, error: error.message };
      }
    }
    const shown = await outline(ctx, slug, loaded, key, shownParams, shownState);
    return { ...(pressed ? { pressed } : {}), shown, ...(phone ? { phone: phoneView(shown.parts, loaded.definition?.style) } : {}) };
  }

  /**
   * A draft as a try runs it (`app`, as apps.get answers it running, by ids for bots): with its own functions (D-139),
   * read once for every query and press of a try, or of an app's tests' every step (appTests.js), as the runtime would
   * read them again for each (runtime.js load).
   */
  async function prepare(ctx, app) {
    if (!app.version?.draft) return app;
    const drafted = await scripts.functionsFor(app.app.id, ctx.options, { draft: true });
    return { ...app, functions: withNamedFormulas(app.definition?.formulas, drafted) };
  }

  return Object.freeze({
    prepare,
    tryScreen
  });
}
