import { FIELD_REFERENCE, ME, celSchema, evaluateFormula, formulaRecord, headingOrder, isFileField, isFormula, plainValue, progressPercent, refersToRemovedField, showValue } from "../shared/formulas.js";
import { COLOUR_NAMES, isMultiple, isSequence, valueHref, withNamedFormulas } from "../shared/index.js";
import { DATA_REFERENCE, dialogRows, formFieldKey, openedDialog } from "../shared/definitions.js";
import { freeFormTable, isFreeForm } from "../shared/freeForms.js";
import { SHOWN_RECORDS, fromScript, pickedAnswer, rowControlName, rowStepPlaces, shownRowButtons, steppedValue } from "../shared/listParts.js";
import { buttonsOf, labelled, listNames, onList, placeLabel, stepPresses } from "../shared/presses.js";
import { SELECTED_MOST, selectActions } from "../shared/selectMany.js";
import { expandLines } from "../shared/lines.js";
import { isBoard } from "../shared/boards.js";
import { lookTone, referencedLook } from "../shared/choiceLooks.js";
import { barPlaces } from "../shared/screenShape.js";
import { sameValue, setsOf } from "../shared/appTests.js";
import { CALLOUT_TONES } from "../shared/richText.js";
import { timerReading, timerWords } from "../shared/timer.js";
import { GateError } from "./validate.js";
import { meOf } from "./runtime.js";
import { phoneView } from "./phoneView.js";
import { boundBoxShown } from "../shared/screenInputs.js";
import { lookAtScreen } from "./trialLook.js";
import { stateHolds, stateStart, stateType, wordsOf } from "../shared/screenState.js";
import { ratingStars } from "../shared/ratings.js";
import { remindWords, remindingFields } from "../shared/reminders.js";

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

/**
 * How a form draws those of its fields (by name, of `table`) that aren't a plain box, as a person sees them (D-334): a
 * rating as its stars to tap, a duration as the words people type for one, a time of day with the device's time picker.
 */
function drawnFields(table, fields) {
  return fields.flatMap((key) => {
    const field = table?.fields.find((entry) => !entry.obsolete && entry.key === key);
    if (field?.type === "rating") return [`${key} as ${ratingStars(field)} stars to tap`];
    if (field?.type === "duration") return [`${key} typed as a duration like 1h30, shown 1 h 30 m`];
    return field?.type === "time" ? [`${key} with a time picker, as 14:30`] : [];
  });
}

/** A form's date-and-time fields that remind (D-334), each as "starts: reminds host 1 hour before". */
const remindsIn = (table, keys) =>
  remindingFields(table).filter((field) => keys.includes(field.key)).map((field) => `${field.key}: ${remindWords(table, field.options.remind)}`);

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

/** The key of the dialog the press at `path` sits in, or null. */
function dialogAt(screen, path) {
  let node = screen;
  let key = null;
  for (const step of String(path || "").split("/").filter(Boolean)) {
    if (node === null || typeof node !== "object") break;
    if (node.type === "dialog") key = node.key;
    node = Array.isArray(node) ? node[Number(step)] : node[step];
  }
  return key;
}

/**
 * Where a row opens the dialog `key` with its record named in a screen value, as a row's Edit does it: its steps set the
 * value to the row's id and open the dialog (`{ "set": { "state": "editing", "value": "=row.id" } }` and
 * `{ "openDialog": "edit" }`, a lines part's Edit too, lines.js). The press of those steps and the screen value, or null.
 */
function rowOpening(screen, key) {
  if (!key) return null;
  for (const button of buttonsOf(screen).filter((entry) => entry.row)) {
    const steps = String(button.press).split("/").reduce((node, step) => (Array.isArray(node) ? node[Number(step)] : node?.[step]), screen);
    if (!Array.isArray(steps) || !steps.some((step) => step?.openDialog !== undefined && openedDialog(step.openDialog) === key)) continue;
    const naming = steps.find((step) => step?.set?.value === "=row.id" && typeof step.set.state === "string");
    if (naming) return { press: button.press, state: naming.set.state };
  }
  return null;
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

/** The saving box in a screen's outline whose save is at `press`, or null. */
function boxIn(value, press) {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = boxIn(entry, press);
      if (found) return found;
    }
    return null;
  }
  if (!value || typeof value !== "object") return null;
  return value.save === press ? value : boxIn(Object.values(value), press);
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
 * What a record page's address or colour row (D-334) adds to its outline, as AppField.vue draws it: the map link an
 * address opens, or the palette colour whose swatch a colour shows; nothing for any other field.
 */
function fieldMarks(field, stored) {
  if (field.type === "address") {
    const opens = valueHref("address", stored);
    return opens ? { opens } : {};
  }
  return field.type === "colour" && COLOUR_NAMES.includes(stored) ? { colour: stored } : {};
}

/** What a form of its own fields (D-334) gives its buttons as `form`: its fields as it opens, valid and unchanged. */
function freeFormScope(free) {
  return {
    variables: { form: { ...celSchema(free), valid: "bool", changed: "bool", values: "map" } },
    values: { form: { ...formulaRecord(free, null), valid: true, changed: false, values: {} } }
  };
}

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
  const named = buttons.filter((button) => labelled(button, press));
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
 * Trying drafts (see above).
 * @param {object} dependencies
 * @param {import("./types.js").AppStore} dependencies.apps
 * @param {import("./types.js").AppRuntime} dependencies.runtime
 * @param {import("./types.js").Scripts} dependencies.scripts the app's formula functions
 */
export function createTrial({ apps, runtime, scripts }) {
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

    // A member's screen reads who is trying it (`me`), as the runtime's page does: their role from their own membership.
    const who = screen.public === true ? null : meOf(ctx);
    const variables = { state: stateTypes, params: Object.fromEntries(Object.keys(paramValues).map((name) => [name, "string"])), data: {}, ...(who ? { me: ME } : {}) };
    const values = { state: stateValues, params: paramValues, data: {}, ...(who ? { me: who } : {}) };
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
    // with nothing in it as "Not set"; any other value as it works out. An address or a colour row says more (fieldMarks).
    const fieldShown = (node, at, scope) => {
      const { record, table } = readFrom(node.value);
      const key = FIELD_REFERENCE.exec(String(node.value || ""))?.[1];
      const field = record && table && key ? table.fields.find((entry) => entry.key === key) : null;
      if (field?.type === "yesno") return { value: record[field.key] === true ? "Yes" : "No" };
      const stored = field ? record[field.key] : evaluate(node.value, at, scope);
      if (stored === undefined || stored === null || stored === "" || (Array.isArray(stored) && !stored.length) || (isFileField(field) && !stored?.name && !stored?.path)) {
        return { value: "Not set" };
      }
      return field ? { value: showValue(field, stored), ...fieldMarks(field, stored) } : { value: shown(node.value, at, scope) };
    };
    const rowScope = (table, record) => (table
      ? { variables: { row: celSchema(table) }, values: { row: formulaRecord(table, record) } }
      : { variables: { row: "map" }, values: { row: record || {} } });
    const queryOf = (reference) => DATA_REFERENCE.exec(String(reference || ""))?.[1];
    const rowDialogs = dialogRows(screen);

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
        // A text in Markdown is told as written, saying so, and a muted one with its tone (D-334), as the phone view draws them.
        case "text": {
          const { record, table } = readFrom(node.value);
          return {
            text: shown(node.value, `${path}/value`, scope, record, table),
            ...(node.format === "markdown" ? { format: "markdown" } : {}),
            ...(node.tone === "muted" ? { tone: "muted" } : {})
          };
        }
        // A callout (D-334): its tone (primary unless it says), its words and the parts it holds; a block of code and its language.
        case "callout":
          return {
            callout: node.value === undefined ? "" : shown(node.value, `${path}/value`, scope),
            tone: CALLOUT_TONES.includes(node.tone) ? node.tone : "primary",
            parts: describe(node.content, `${path}/content`, scope)
          };
        case "code":
          return { code: shown(node.value, `${path}/value`, scope), ...(node.language ? { language: node.language } : {}) };
        // A timer (D-334) as it shows at the moment it's tried, and whether it still counts.
        case "timer": {
          const moment = (key) => evaluate(node[key], `${path}/${key}`, scope);
          const reading = timerReading({ from: moment("from"), to: moment("to"), stop: moment("stop"), down: node.to !== undefined }, Date.now());
          return { timer: node.label === undefined ? "" : shown(node.label, `${path}/label`, scope), counts: reading.counts, shows: timerWords(reading.seconds), state: reading.state };
        }
        // A chip's tone as drawn (D-334): its own, else its value's when that is a choice with a look.
        case "chip": {
          const { record, table } = readFrom(node.value);
          const tone = node.tone === undefined ? lookTone(referencedLook(node.value, table, record)) : evaluate(node.tone, `${path}/tone`, scope);
          return { chip: shown(node.value, `${path}/value`, scope), ...(tone ? { tone } : {}) };
        }
        // A record page's head, its one focal value and a notice (D-177), as a person reads them.
        case "header":
          return { header: shown(node.title, `${path}/title`, scope), ...(node.subtitle === undefined ? {} : { subtitle: shown(node.subtitle, `${path}/subtitle`, scope) }) };
        case "focus":
          return { focus: shown(node.value, `${path}/value`, scope), label: shown(node.label, `${path}/label`, scope) };
        case "notice":
          return { notice: shown(node.text, `${path}/text`, scope), ...(node.title === undefined ? {} : { title: shown(node.title, `${path}/title`, scope) }) };
        case "field":
          return { field: shown(node.label, `${path}/label`, scope), ...fieldShown(node, `${path}/value`, scope) };
        case "button":
          return {
            button: shown(node.label, `${path}/label`, scope),
            press: `${path}/do`,
            // A record page's action in the bar offers its Undo after it ran (D-334), pressed as its own.
            ...(Array.isArray(node.undo) ? { undo: `${path}/undo` } : {}),
            ...(evaluate(node.disabled, `${path}/disabled`, scope) === true ? { disabled: true } : {})
          };
        // A box keeping a date, a yes/no or a choice (D-334, screenInputs.js) also tells its kind and what it holds.
        case "input":
          return { input: shown(node.label, `${path}/label`, scope), ...(node.bind ? { bind: node.bind } : {}), ...boundBoxShown(node, node.bind ? evaluate(`=${node.bind}`, `${path}/bind`, scope) : null), ...(node.onEnter ? { enter: `${path}/onEnter` } : {}), ...(node.onSave ? { value: shown(node.value, `${path}/value`, scope), save: `${path}/onSave` } : {}), ...(node.step ? { step: node.step, presses: stepPresses(node) } : {}) };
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
          // Grouped by a date's band, the list draws its headings in the bands' order (headingOrder), so its first items
          // are the first band's.
          const order = headingOrder(node.groupBy);
          const place = (record) => {
            const heading = shown(node.groupBy, `${path}/groupBy`, rowScope(table, record), record, table);
            return order.includes(heading) ? order.indexOf(heading) : order.length;
          };
          const drawn = order
            ? records.map((record) => ({ record, at: place(record) })).sort((a, b) => a.at - b.at).map(({ record }) => record)
            : records;
          const items = drawn.slice(0, ROWS_SHOWN).map((record) => {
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
            // A row's or a card's chip and its tone as drawn (D-334): the part's own tone, else its value's when that is a
            // choice with a look.
            const [chip, chipAt] = node.trailing?.chip ? [node.trailing.chip, `${path}/trailing/chip`] : [node.type === "feed" ? null : node.chip, `${path}/chip`];
            if (chip?.value !== undefined) {
              item.chip = shown(chip.value, `${chipAt}/value`, scope, record, table);
              const tone = chip.tone === undefined ? lookTone(referencedLook(chip.value, table, record)) : evaluate(chip.tone, `${chipAt}/tone`, scope);
              if (tone) item.chipTone = tone;
            }
            // A row's own icon and its tone as worked out (D-334), which the list draws leading the item; a list's one plain
            // icon, the same on every row, says nothing of the row.
            if (node.type === "list" && typeof node.leading?.icon === "string" && (isFormula(node.leading.icon) || node.leading.tone !== undefined)) {
              item.icon = String(evaluate(node.leading.icon, `${path}/leading/icon`, scope) ?? "");
              const tone = node.leading.tone === undefined ? undefined : evaluate(node.leading.tone, `${path}/leading/tone`, scope);
              if (tone) item.iconTone = tone;
            }
            // A row's switch as a screen reader names it (AppList.vue: its label and the item's title, "In use: cli") and
            // whether it's on, so a press shows the row as its steps left it.
            if (node.trailing?.switch) {
              item.switch = {
                name: rowControlName(node.trailing.switch.label, item.title === "—" ? "" : item.title) || "On or off",
                on: evaluate(node.trailing.switch.checked, `${path}/trailing/switch/checked`, scope) === true
              };
            }
            // A life ring's words, beside it as a person reads them (D-171).
            if (node.life?.label !== undefined) item.life = shown(node.life.label, `${path}/life/label`, scope, record, table);
            // The row's buttons its showIf keeps (a choice field's moves, D-334), when they differ from row to row.
            const offers = shownRowButtons(node, (formula, place) => evaluate(formula, `${path}/${place}`, scope));
            if (offers) item.offers = offers;
            return item;
          });
          return {
            [node.type]: name,
            items,
            total: result.total ?? records.length,
            ...(records.length ? {} : { empty: node.empty || "Nothing here yet." }),
            ...(node.type === "chips" && node.menu ? { menu: node.menu } : {}),
            // A list or cards in their own order (D-334): the field each move renumbers, as a phone's view tells it.
            ...(typeof node.order === "string" ? { order: node.order } : {}),
            // Its rows picked together (D-334): Select, and the actions its bar runs on the rows picked, each pressed on a
            // row here as the one picked.
            ...(node.type === "list" && selectActions(node).length ? { picks: { actions: selectActions(node).map(([action]) => action.label), most: SELECTED_MOST } } : {}),
            presses: rowStepPlaces(node).map(([place]) => ({ label: placeLabel(node, place), press: `${path}/${place}` }))
          };
        }
        // A segmented button: its label, its options' and the one chosen, as the person reads them; the Builder chooses
        // with app_try's state, as the screen keeps it.
        case "segmented": {
          const kept = evaluate(`=${node.bind}`, `${path}/bind`, scope);
          const options = Array.isArray(node.options) ? node.options : [];
          return {
            segmented: shown(node.label, `${path}/label`, scope),
            options: options.map((option) => option?.label ?? ""),
            chosen: options.find((option) => option?.value === kept)?.label ?? "",
            bind: node.bind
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
          // A form of its own fields (D-334) asks for values no record keeps, and adds none.
          if (isFreeForm(node)) {
            const free = freeFormTable(node);
            return { form: "of its own fields (saves no record)", fields: free.fields.map((field) => field.key), buttons: describe(node.buttons, `${path}/buttons`, { ...scope, ...freeFormScope(free) }) };
          }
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
          // Its sequence fields (D-334): shown, never typed, numbered by the app as the record is added.
          const numbered = fields.filter((key) => isSequence(table?.fields.find((field) => !field.obsolete && field.key === key)));
          const drawn = drawnFields(table, fields);
          const reminds = remindsIn(table, fields); // its date fields' reminders (D-334), sent by the platform once saved
          // Its person and link fields holding several (D-334): each picks several, shown as chips; its file and picture
          // fields holding several each add files onto their list.
          const listed = fields.filter((key) => isMultiple(table?.fields.find((field) => !field.obsolete && field.key === key)));
          const filesOf = (key) => isFileField(table?.fields.find((field) => !field.obsolete && field.key === key));
          const several = listed.filter((key) => !filesOf(key));
          const files = listed.filter(filesOf);
          return {
            form: node.table ? `new ${node.table}` : `edit ${table?.key ?? "?"}${record ? ` ${record.id}` : " (no record)"}`,
            fields,
            ...(numbered.length ? { numbered } : {}),
            ...(drawn.length ? { drawn } : {}),
            ...(reminds.length ? { reminds } : {}),
            ...(several.length ? { several } : {}),
            ...(files.length ? { files } : {}),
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
        case "dialog": {
          // A dialog opened with its row (D-334) is described as its opening list's first row would show it, naming that
          // row (`row`: its list and its id, null with no rows), whose id a press inside it is sent with.
          const rows = rowDialogs.get(node.key);
          if (rows === undefined) return { dialog: node.key, title: shown(node.title, `${path}/title`, scope), parts: describe(node.content, `${path}/content`, scope) };
          const first = Array.isArray(data[rows]?.records) ? (data[rows].records[0] ?? null) : null;
          const row = rowScope(queryTable(rows), first);
          const inner = { variables: { ...scope.variables, ...row.variables }, values: { ...scope.values, ...row.values } };
          return { dialog: node.key, row: { from: rows, id: first?.id ?? null }, title: shown(node.title, `${path}/title`, inner), parts: describe(node.content, `${path}/content`, inner) };
        }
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
      // A value none of its rows has (a "name" on rows titled by their number) is said, with the values one of them has.
      const absent = rows.length ? Object.keys(row).filter((key) => !rows.some((entry) => entry && typeof entry === "object" && Object.hasOwn(entry, key))) : [];
      const has = absent.length ? Object.fromEntries(Object.entries(rows[0]).filter(([key, value]) => !["id", "obsolete"].includes(key) && value !== null && typeof value !== "object").slice(0, 4)) : {};
      const instead = absent.length
        ? ` Its rows have no value ${absent.map((key) => `"${key}"`).join(" or ")}: name a row by values they have${Object.keys(has).length ? `, such as ${JSON.stringify(has)}` : ""}.`
        : "";
      throw new GateError(400, `No row with ${JSON.stringify(row)} in ${name}'s rows (${count}${rows.length ? `, such as ${shown}` : ""}).${instead}`, {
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
   * @param {Parameters<typeof lookAtScreen>[0] | null} [made.look] with what a model sees on the screen's picture
   *   (D-334, trialLook.js): the renderer and the model, for the Builder's look
   */
  async function tryScreen(ctx, { slug, screen: screenKey, params = {}, state = {}, press = null, list = null, values = {}, row = null, typed = "" }, { prepared = null, phone = false, look = null } = {}) {
    const loaded = prepared ?? (await prepare(ctx, await apps.get(slug, { version: "draft", botNames: false, running: true }, ctx.options)));
    if (!loaded.version?.draft) {
      throw new GateError(409, "This app has no draft to try: save a draft first.", { code: "apps_draft_missing" });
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
      let pressState = state; // the screen's values as the press finds them
      try {
        // A press in a dialog a row's Edit opens, its record named in a screen value, runs on the row given: the screen
        // sets that value as the row's Edit opens the dialog, so a save there changes the row's record.
        const opening = !button.row && row !== null ? rowOpening(running, dialogAt(running, button.press)) : null;
        if (opening) {
          const named = await rowOf(ctx, slug, loaded, key, opening.press, row, state, params);
          pressState = { ...state, [opening.state]: String(named !== null && typeof named === "object" ? named.id : named) };
        }
        // Pressed as the screen shows it: a button its showIf hides, or the part it sits in, isn't there to press. Worked
        // out on the screen as it is before the press, only for a button a showIf can hide. A row's button is left to its
        // row's own steps: the outline shows only the first row's.
        const hidden = !button.row && shownOnlyIf(running, button.press)
          && hiddenIn((await outline(ctx, slug, loaded, key, params, pressState)).parts, button.press);
        if (hidden) {
          const label = button.label ?? button.press;
          throw new GateError(409, `"${label}" isn't on the screen right now (its showIf hides it), so it can't be pressed.`, { code: "apps_button_hidden" });
        }
        const pressedRow = button.row ? await rowOf(ctx, slug, loaded, key, button.press, row, pressState, params) : row;
        // Pressed as the screen shows it: a button its `disabled` turns off isn't pressed (runtime.js asShown).
        // A box's − or + saves what a tap saves: the value it shows (a money box's cents in units, an empty one 0) moved by
        // its step (AppSaveInput.vue bump).
        let saving = typed;
        if (button.step) {
          const shownValue = Number(boxIn((await outline(ctx, slug, loaded, key, params, pressState)).parts, button.press)?.value);
          const base = Number.isFinite(shownValue) ? (button.money ? shownValue / 100 : shownValue) : 0;
          saving = String(steppedValue(base, button.step, button.sign));
        }
        const result = await runtime.action(ctx, { slug, version: "draft", screen: key, path: button.press, row: pressedRow, values, typed: saving, state: pressState, params, loaded, asShown: true });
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
          shownState = { ...pressState, ...setsOf(result.effects) };
        }
      } catch (error) {
        if (!(error?.statusCode < 500)) throw error;
        pressed = { button: button.label ?? button.press, ok: false, error: error.message };
      }
    }
    const shown = await outline(ctx, slug, loaded, key, shownParams, shownState);
    // The picture is of the screen the tryout ended on, after its outline.
    const looked = look ? { look: await lookAtScreen(look, { slug, screen: key, params: shownParams }) } : {};
    const onPhone = phone ? { phone: phoneView(shown.parts, loaded.definition?.style) } : {};
    return { ...(pressed ? { pressed } : {}), shown, ...onPhone, ...looked };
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
