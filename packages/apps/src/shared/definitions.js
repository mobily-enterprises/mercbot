import { Environment } from "@mobily-enterprises/cel-js";
import { BOARD_FIELDS } from "./boards.js";
import { isFormula } from "./formulas.js";
import { dottedPlace, mapRowFormulas, rowStepPlaces } from "./listParts.js";
import { selectActions } from "./selectMany.js";
import { PIECE_FIELDS, PIECE_ROW_FORMULAS } from "./library.js";

// App definitions are stored by permanent table and field ids and shown by name (D-35): the Builder
// and the renderer always see current names, so renaming a field never touches an app, and
// removing one can find every use exactly. The same walk converts in both directions.
const parser = new Environment({ unlistedVariablesAreDyn: true });
const PAGE_NAMES = new Set(["state", "params", "data", "row", "form", "user", "today", "now", "visitor", "me", "input"]);
const FORM_EXTRAS = new Set(["valid", "changed", "values"]);
// The parts whose lines, checkbox and steps are over their rows (D-167, listParts.js).
const ROW_PARTS = new Set(["list", "chips", "select", "cards", "gallery", "feed"]);
/** A plain object: what definitions, written by a model, hold where an object belongs. */
export const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
/** Whether any of a list of steps passes `test`, an `if`'s branches included at any depth; only an object is a step. */
export const someStep = (steps, test) => (Array.isArray(steps) ? steps : [])
  .some((step) => isObject(step) && (test(step) || (isObject(step.if) && (someStep(step.if.then, test) || someStep(step.if.else, test)))));
/** A part's reference to one of its screen's data queries, "=data.<name>": its first group is the query's name. */
export const DATA_REFERENCE = /^=data\.(\w+)$/u;
/** The field a form's entry shows: its key, or `{ field, … }`'s; a heading shows none. */
export const formFieldKey = (entry) => (typeof entry === "string" ? entry : entry?.field);
/** A form's section heading among its fields (Material 3's subheader), `{ "heading": "Delivery" }`: it names no field. */
export const isFormHeading = (entry) => isObject(entry) && Object.hasOwn(entry, "heading");

/** The dialog a step opens: `{ "openDialog": "<key>" }`, or `{ "openDialog": { "key", "row": "=row" } }` opening it with its row. */
export const openedDialog = (value) => (isObject(value) ? value.key : value);

/**
 * The query whose rows each dialog of a screen is opened with (D-334, `{ "openDialog": { "key", "row": "=row" } }`), by the
 * dialog's key: the `rows` of the table, list, cards or board whose row's steps open it. A dialog opened with rows of two
 * queries keeps the first; the save check refuses one whose second is another table's.
 */
export function dialogRows(screen) {
  const found = new Map();
  const walk = (value, rows) => {
    if (Array.isArray(value)) return value.forEach((entry) => walk(entry, rows));
    if (!isObject(value)) return;
    const holdsRows = value.type === "table" || ROW_PARTS.has(value.type) || Object.hasOwn(BOARD_FIELDS, value.type || "");
    const own = holdsRows ? (DATA_REFERENCE.exec(String(value.rows ?? ""))?.[1] ?? null) : rows;
    const opened = value.openDialog;
    if (isObject(opened) && opened.row === "=row" && own && typeof opened.key === "string" && !found.has(opened.key)) found.set(opened.key, own);
    for (const [key, inner] of Object.entries(value)) if (key !== "openDialog") walk(inner, own);
  };
  walk(screen?.content, null);
  return found;
}

/**
 * A copy of a definition to convert in place, in which no object or list is in two places: a definition made in code
 * may use one in several (structuredClone keeps them shared), and each place is converted on its own.
 */
const ownCopy = (value) => {
  if (Array.isArray(value)) return value.map(ownCopy);
  return value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, ownCopy(inner)])) : value;
};

/**
 * Rewrites field names inside one formula. `scope` maps row/form to a table and names data
 * queries; `bareTable` is the table whose fields appear bare (a query's `where`).
 */
function rewriteFormula(source, scope, map, report) {
  let ast;
  try {
    ast = parser.parse(source.slice(1)).ast;
  } catch {
    return source; // Not a formula we can read; the save check reports it.
  }
  const edits = [];
  const fieldAt = (table, name, start, end) => {
    if (!table || name === "id") return; // every record's own id, never a field
    const replacement = map.field(table, name);
    if (replacement === null) report(map.unknownField(table, name));
    else if (replacement !== name) edits.push({ start: start + 1, end: end + 1, text: replacement });
  };
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(walk);
    if (node.op === "id") {
      if (scope.bareTable && !PAGE_NAMES.has(node.args)) fieldAt(scope.bareTable, node.args, node.start, node.end);
      return;
    }
    if (node.op === ".") {
      const [object, property] = node.args;
      const propertyStart = node.end - property.length;
      // `record`: the record a form just added, in what it sends on submit (D-137).
      if (object.op === "id" && (object.args === "row" || object.args === "form" || object.args === "record")) {
        if (!(object.args === "form" && FORM_EXTRAS.has(property))) fieldAt(scope[object.args], property, propertyStart, node.end);
        return;
      }
      if (object.op === "." && object.args[0].op === "id" && object.args[0].args === "data") {
        fieldAt(scope.records?.[object.args[1]], property, propertyStart, node.end);
        return;
      }
      return walk(object);
    }
    walk(node.args);
  };
  walk(ast);
  let text = source;
  for (const edit of edits.sort((a, b) => b.start - a.start)) text = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
  return text;
}

/**
 * A formula over one table's own fields, written bare like a filter (a calculated field's, D-78), by
 * names → by ids, for storing: { formula, errors }, each error naming an unknown or removed field.
 */
export function tableFormulaToIds(source, table) {
  const errors = [];
  const live = table.fields.filter((field) => !field.obsolete);
  const formula = rewriteFormula(source, { bareTable: table.id }, {
    field: (_tableId, name) => live.find((field) => field.key === name)?.id ?? null,
    unknownField: (_tableId, name) => `${table.key} has no field "${name}".${suggestField(table, name)}`
  }, (message) => errors.push(message));
  return { formula, errors };
}

/** The same formula by ids → by current names; a removed field keeps its id, so the formula shows "—". */
export function tableFormulaToNames(source, table) {
  return rewriteFormula(source, { bareTable: table.id }, {
    field: (_tableId, id) => {
      const field = table.fields.find((entry) => entry.id === id);
      return field && !field.obsolete ? field.key : id;
    },
    unknownField: () => ""
  }, () => {});
}

/** The fields one formula reads, as [table, field name] pairs; `scope` as for rewriteFormula. */
export function fieldsIn(source, scope) {
  const found = [];
  if (isFormula(source)) {
    rewriteFormula(source, scope, { field: (table, name) => (found.push([table, name]), name), unknownField: () => "" }, () => {});
  }
  return found;
}

/**
 * The names a formula calls as functions, with how many values each call passes; with `methods`, also those it calls
 * on a value, such as name.contains(x).
 */
export function callsIn(source, { methods = false } = {}) {
  const calls = [];
  let ast;
  try {
    ast = parser.parse(source.slice(1)).ast;
  } catch {
    return calls;
  }
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(walk);
    if (node.op === "call") calls.push({ name: node.args[0], count: Array.isArray(node.args[1]) ? node.args[1].length : 0 });
    if (methods && node.op === "rcall") calls.push({ name: node.args[0], count: Array.isArray(node.args[2]) ? node.args[2].length : 0 });
    walk(node.args);
  };
  walk(ast);
  return calls;
}

/**
 * The first chain that leads from `start` back to it, following `next(name)` (fields a calculated field uses, named
 * formulas a formula calls), as [start, …, start], or null.
 */
export function cycleFrom(start, next) {
  const path = [];
  const seen = new Set();
  const walk = (name) => {
    if (path.length && name === start) return true;
    if (seen.has(name)) return false;
    seen.add(name);
    path.push(name);
    for (const following of next(name)) if (walk(following)) return true;
    path.pop();
    return false;
  };
  return walk(start) ? [...path, start] : null;
}

/**
 * Walks a definition, calling map.convertTable / map.field on every table and field reference.
 * map.field(table, name) returns the other form, or null when unknown (reported with its path).
 */
function convertDefinition(definition, map) {
  const errors = [];
  const out = ownCopy(definition || {});
  // Definitions come from a model: anything of the wrong shape is walked past, and the save check reports it.
  const listOf = (value) => (Array.isArray(value) ? value : []);
  const entriesOf = (value) => (isObject(value) ? Object.entries(value) : []);
  const formula = (value, scope, path) =>
    isFormula(value) ? rewriteFormula(value, scope, map, (message) => errors.push({ path, message })) : value;
  /** An object of formulas (a piece's focus, chip or life), each converted at its own key. */
  const formulasOf = (object, scope, path) =>
    Object.fromEntries(Object.entries(object).map(([key, value]) => [key, formula(value, scope, `${path}.${key}`)]));
  const table = (name, path) => {
    const result = map.convertTable(name);
    if (result === null) errors.push({ path, message: map.unknownTable(name) });
    return result ?? name;
  };
  /** [converted reference, table id]: fields are always looked up by the table's id. */
  const tableRef = (name, path) => {
    const converted = table(name, path);
    return [converted, map.idOf(name, converted)];
  };
  const field = (tableId, name, path) => {
    const result = map.field(tableId, name);
    if (result === null) errors.push({ path, message: map.unknownField(tableId, name) });
    return result ?? name;
  };

  for (const [screenKey, screen] of entriesOf(out.screens)) {
    if (!screen || typeof screen !== "object") continue;
    const base = `screens.${screenKey}`;
    const records = {};
    const lists = {};
    const grouped = new Set();
    for (const [queryName, query] of entriesOf(screen.data)) {
      const path = `${base}.data.${queryName}`;
      if (!query || typeof query !== "object") continue;
      if (query.record) [query.record, records[queryName]] = tableRef(query.record, `${path}.record`);
      if (query.from) [query.from, lists[queryName]] = tableRef(query.from, `${path}.from`);
      const own = records[queryName] || lists[queryName];
      const scope = { records };
      if (query.input && typeof query.input === "object") {
        for (const key of Object.keys(query.input)) query.input[key] = formula(query.input[key], scope, `${path}.input.${key}`);
      }
      if (query.id) query.id = formula(query.id, scope, `${path}.id`);
      if (query.where) query.where = formula(query.where, { ...scope, bareTable: own }, `${path}.where`);
      if (typeof query.sort === "string" && !query.sort.startsWith("=")) query.sort = (query.sort.startsWith("-") ? "-" : "") + field(own, query.sort.replace(/^-/u, ""), `${path}.sort`);
      for (const key of ["groupBy", "sum", "avg"]) if (query[key]) query[key] = field(own, query[key], `${path}.${key}`);
      // A totals query's rows are its groups ({ key, count, total }), not its table's records (D-191's chips).
      if (query.groupBy) grouped.add(queryName);
      // How often (D-164): its date and amount fields.
      if (query.every && typeof query.every === "object") {
        query.every = Object.fromEntries(Object.entries(query.every).map(([key, value]) =>
          [key, ["date", "amount"].includes(key) && typeof value === "string" ? field(own, value, `${path}.every.${key}`) : value]));
      }
    }
    const queryTable = (reference, kind) => {
      const name = /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1];
      if (!name || (kind === "list" && grouped.has(name))) return undefined;
      return (kind === "record" ? records : lists)[name];
    };
    // The screen's title in its top bar (D-167), a formula of its records like any part's.
    if (screen.title !== undefined) screen.title = formula(screen.title, { records }, `${base}.title`);

    const steps = (list, scope, path) => {
      listOf(list).forEach((step, index) => {
        if (!isObject(step)) return;
        const at = `${path}[${index}]`;
        if (step.go?.params) {
          for (const key of Object.keys(step.go.params)) {
            step.go.params[key] = formula(step.go.params[key], scope, `${at}.go.params.${key}`);
          }
        }
        if (step.notify) step.notify = formula(step.notify, scope, `${at}.notify`);
        // A celebration's words and a screen value a step sets are formulas too, so a rename reaches them.
        if (step.celebrate) step.celebrate = formula(step.celebrate, scope, `${at}.celebrate`);
        if (isObject(step.set) && step.set.value !== undefined) step.set.value = formula(step.set.value, scope, `${at}.set.value`);
        // An address to open, words to copy and a share's words and address (D-334).
        if (typeof step.open === "string") step.open = formula(step.open, scope, `${at}.open`);
        if (typeof step.copy === "string") step.copy = formula(step.copy, scope, `${at}.copy`);
        if (isObject(step.share)) {
          for (const key of ["text", "url"]) if (typeof step.share[key] === "string") step.share[key] = formula(step.share[key], scope, `${at}.share.${key}`);
        }
        if (step.askBot?.task) step.askBot.task = formula(step.askBot.task, scope, `${at}.askBot.task`);
        if (step.runScript?.input && typeof step.runScript.input === "object") {
          for (const key of Object.keys(step.runScript.input)) {
            step.runScript.input[key] = formula(step.runScript.input[key], scope, `${at}.runScript.input.${key}`);
          }
        }
        if (step.create) {
          const [converted, target] = tableRef(step.create.table, `${at}.create.table`);
          step.create.table = converted;
          step.create.values = mapValues(step.create.values, target, scope, `${at}.create.values`);
          if (step.create.preset) step.create.preset = mapValues(step.create.preset, target, scope, `${at}.create.preset`);
        }
        // "=row" is a row's own record, in its actions, click and swipe: its fields are the row's table's; "=rows" the
        // rows picked on a list (D-334), of the same table.
        if (step.update) {
          const target = ["=row", "=rows"].includes(step.update.record) ? scope.row : queryTable(step.update.record, "record");
          step.update.set = mapValues(step.update.set, target, scope, `${at}.update.set`);
        }
        if (step.if && typeof step.if === "object") {
          if (step.if.when !== undefined) step.if.when = formula(step.if.when, scope, `${at}.if.when`);
          steps(step.if.then, scope, `${at}.if.then`);
          steps(step.if.else, scope, `${at}.if.else`);
        }
      });
    };
    const mapValues = (values, target, scope, path) => {
      if (typeof values === "string") return formula(values, scope, path);
      if (!values || typeof values !== "object") return values;
      return Object.fromEntries(
        Object.entries(values).map(([key, value]) => [field(target, key, `${path}.${key}`), formula(value, scope, `${path}.${key}`)])
      );
    };

    // A dialog opened with its row (D-334): its parts' formulas and steps are over the opening rows' table.
    const rowDialogs = dialogRows(screen);
    const node = (item, outer, path) => {
      if (!item || typeof item !== "object") return;
      const opener = item.type === "dialog" ? rowDialogs.get(item.key) : undefined;
      const scope = opener === undefined ? outer : { ...outer, row: queryTable(`=data.${opener}`, "list") };
      const rowParts = ROW_PARTS.has(item.type); // their steps are converted with their row formulas
      let inner = scope;
      if (item.type === "table") inner = { ...scope, row: queryTable(item.rows, "list") };
      if (item.type === "form" && item.table) {
        const [converted, target] = tableRef(item.table, `${path}.table`);
        item.table = converted;
        inner = { ...scope, form: target };
        // What it sends on submit sees the record it added (D-137).
        listOf(item.onSubmit).forEach((send, index) => {
          for (const [kind, settings] of entriesOf(send)) {
            for (const [key, value] of entriesOf(settings)) settings[key] = formula(value, { ...scope, record: target }, `${path}.onSubmit[${index}].${kind}.${key}`);
          }
        });
      } else if (item.type === "form" && !item.record) {
        // A form of its own fields (D-334, freeForms.js): its `form` is no table's, and its sends read the screen's records.
        listOf(item.onSubmit).forEach((send, index) => {
          for (const [kind, settings] of entriesOf(send)) {
            for (const [key, value] of entriesOf(settings)) settings[key] = formula(value, scope, `${path}.onSubmit[${index}].${kind}.${key}`);
          }
        });
      } else if (item.type === "form") {
        inner = { ...scope, form: queryTable(item.record, "record") };
      } else if (item.type === "lines") {
        // Line items (lines.js): its table, the link back to the shown record, its columns' rows and its form's fields.
        const [converted, target] = tableRef(item.table, `${path}.table`);
        item.table = converted;
        if (typeof item.link === "string") item.link = field(target, item.link, `${path}.link`);
        // What every new line is given besides its link (a shared list's namespace), by field ids.
        if (item.preset) item.preset = mapValues(item.preset, target, scope, `${path}.preset`);
        inner = { ...scope, row: target, form: target };
      } else if (item.type === "record") {
        // A record page piece (library.js): its table, its fields by name, and its formulas over the shown record.
        const [converted, target] = tableRef(item.from, `${path}.from`);
        item.from = converted;
        inner = { ...scope, row: target };
        const over = (value, at) => formula(value, inner, at);
        for (const key of ["title", "subtitle", "image"]) if (item[key] !== undefined) item[key] = over(item[key], `${path}.${key}`);
        // The choice field whose moves its bar offers (D-334), by id; true stays as it is.
        if (typeof item.moves === "string") item.moves = field(target, item.moves, `${path}.moves`);
        if (isObject(item.focus)) item.focus = formulasOf(item.focus, inner, `${path}.focus`);
        // Its own bar actions' steps, Undo, question and showIf run on the shown record, as a row's do (D-334).
        listOf(item.actions).forEach((action, index) => {
          if (!isObject(action)) return;
          steps(action.do, inner, `${path}.actions[${index}].do`);
          steps(action.undo, inner, `${path}.actions[${index}].undo`);
          for (const key of ["confirm", "showIf"]) if (action[key] !== undefined) action[key] = over(action[key], `${path}.actions[${index}].${key}`);
        });
        for (const list of ["chips", "notices"]) {
          if (Array.isArray(item[list])) item[list] = item[list].map((entry, index) => (isObject(entry) ? formulasOf(entry, inner, `${path}.${list}[${index}]`) : entry));
        }
        if (Array.isArray(item.edit)) {
          item.edit = item.edit.map((entry, index) => (typeof entry === "string"
            ? field(target, entry, `${path}.edit[${index}]`)
            : isObject(entry) ? { ...entry, field: field(target, entry.field, `${path}.edit[${index}]`) } : entry));
        }
        if (Array.isArray(item.fields)) {
          item.fields = item.fields.map((entry, index) => {
            const at = `${path}.fields[${index}]`;
            if (typeof entry === "string") return field(target, entry, at);
            if (!isObject(entry)) return entry;
            return { ...entry, ...(typeof entry.field === "string" ? { field: field(target, entry.field, at) } : {}), ...(entry.value === undefined ? {} : { value: over(entry.value, `${at}.value`) }) };
          });
        }
      } else if (item.type === "records") {
        // A records piece (library.js): its table, its filter over the table's fields, the fields it names, and its
        // lines, picture, headings, columns and form fields over the record.
        const [converted, target] = tableRef(item.from, `${path}.from`);
        item.from = converted;
        // A script's rows (`rows`) are the script's, by names, as a free list's are; its forms are the table's.
        inner = { ...scope, row: isObject(item.rows) ? undefined : target, form: target };
        if (item.where !== undefined) item.where = formula(item.where, { ...scope, bareTable: target }, `${path}.where`);
        if (isObject(item.tick)) {
          item.tick = { ...item.tick, checked: formula(item.tick.checked, inner, `${path}.tick.checked`) };
          for (const key of ["do", "undo"]) steps(item.tick[key], inner, `${path}.tick.${key}`);
        }
        if (isObject(item.preset)) item.preset = mapValues(item.preset, target, scope, `${path}.preset`);
        // Its rows picked together (D-334): each action's steps, Undo and question over its records, as its list's are.
        for (const [action, index] of selectActions(item)) {
          const at = `${path}.select.actions[${index}]`;
          for (const key of ["do", "undo"]) steps(action[key], inner, `${at}.${key}`);
          if (action.confirm !== undefined) action.confirm = formula(action.confirm, inner, `${at}.confirm`);
        }
        if (isObject(item.chip)) item.chip = formulasOf(item.chip, inner, `${path}.chip`);
        if (isObject(item.life)) item.life = formulasOf(item.life, inner, `${path}.life`);
        if (isObject(item.rows?.input)) for (const key of Object.keys(item.rows.input)) item.rows.input[key] = formula(item.rows.input[key], scope, `${path}.rows.input.${key}`);
        for (const key of PIECE_FIELDS) {
          if (typeof item[key] !== "string") continue;
          const sign = key === "sort" && item[key].startsWith("-") ? "-" : "";
          item[key] = sign + field(target, item[key].slice(sign.length), `${path}.${key}`);
        }
        // A filter over several fields (D-334, pieceFilters.js) names each.
        if (Array.isArray(item.filter)) item.filter = item.filter.map((name, index) => (typeof name === "string" ? field(target, name, `${path}.filter[${index}]`) : name));
        // The fields its search looks in, and its sort menu's fields (D-334, pieceSearch.js).
        if (Array.isArray(item.searchIn)) item.searchIn = item.searchIn.map((name, index) => (typeof name === "string" ? field(target, name, `${path}.searchIn[${index}]`) : name));
        if (Array.isArray(item.sorts)) {
          item.sorts = item.sorts.map((entry, index) => {
            if (!isObject(entry) || typeof entry.sort !== "string") return entry;
            const sign = entry.sort.startsWith("-") ? "-" : "";
            return { ...entry, sort: sign + field(target, entry.sort.slice(sign.length), `${path}.sorts[${index}].sort`) };
          });
        }
        for (const key of PIECE_ROW_FORMULAS) if (item[key] !== undefined) item[key] = formula(item[key], inner, `${path}.${key}`);
        // Its cards' buttons (D-328): their steps, Undo, question and showIf run on the card's record (D-334).
        listOf(item.actions).forEach((action, index) => {
          if (!isObject(action)) return;
          for (const key of ["do", "undo"]) steps(action[key], inner, `${path}.actions[${index}].${key}`);
          for (const key of ["confirm", "showIf"]) if (action[key] !== undefined) action[key] = formula(action[key], inner, `${path}.actions[${index}].${key}`);
        });
      } else if (rowParts) {
        // A list's or chips' lines, checkbox and steps are over the row (D-167, listParts.js).
        inner = { ...scope, row: queryTable(item.rows, "list") };
        mapRowFormulas(item, (value, place) => formula(value, inner, `${path}.${place}`));
        for (const [place, list] of rowStepPlaces(item)) {
          steps(list, inner, `${path}.${dottedPlace(place)}`);
        }
        // A feed's time (D-177) is a field of its rows' table.
        if (item.type === "feed" && typeof item.time === "string") item.time = field(inner.row, item.time, `${path}.time`);
        // A list's or cards' own order (D-334) is a field of its rows' table.
        if (["list", "cards"].includes(item.type) && typeof item.order === "string") item.order = field(inner.row, item.order, `${path}.order`);
      } else if (BOARD_FIELDS[item.type]) {
        // A board's, calendar's or timeline's fields (boards.js), and its card words and status chip over the row.
        inner = { ...scope, row: queryTable(item.rows, "list") };
        for (const key of BOARD_FIELDS[item.type]) if (typeof item[key] === "string") item[key] = field(inner.row, item[key], `${path}.${key}`);
        for (const key of ["title", "subtitle"]) if (item[key] !== undefined) item[key] = formula(item[key], inner, `${path}.${key}`);
        if (isObject(item.chip)) item.chip = formulasOf(item.chip, inner, `${path}.chip`);
      }
      for (const [key, value] of Object.entries(item)) {
        if (["content", "rowActions", "buttons", "tabs", "columns", "fields", "do", "onRowClick", "onClick", "onSubmit", "swipe", "onEnter", "onSave"].includes(key)) continue;
        // A list's headings are a formula of its row (D-165).
        if (item.type === "table" && key === "groupBy") {
          item.groupBy = formula(value, inner, `${path}.groupBy`);
          continue;
        }
        if (item.type === "lines" && key === "preset") continue;
        if (rowParts && key !== "rows") continue;
        if (item.type === "records" && ["from", "where", "rows", "life", "preset", "chip", "actions", "searchIn", "sorts", ...PIECE_FIELDS, ...PIECE_ROW_FORMULAS].includes(key)) continue;
        if (item.type === "record") continue; // converted above
        if (BOARD_FIELDS[item.type] && ["title", "subtitle", "chip", ...BOARD_FIELDS[item.type]].includes(key)) continue;
        item[key] = formula(value, scope, `${path}.${key}`);
      }
      if (item.type === "view" && item.params && typeof item.params === "object") {
        for (const key of Object.keys(item.params)) item.params[key] = formula(item.params[key], scope, `${path}.params.${key}`);
      }
      // A table's columns are a list; a grid's `columns` is just a number.
      listOf(item.columns).forEach((column, index) => {
        for (const [key, value] of entriesOf(column)) column[key] = formula(value, inner, `${path}.columns[${index}].${key}`);
      });
      if (Array.isArray(item.fields) && item.type !== "record") {
        item.fields = item.fields.map((entry, index) => {
          const at = `${path}.fields[${index}]`;
          if (typeof entry === "string") return field(inner.form, entry, at);
          if (!isObject(entry) || isFormHeading(entry)) return entry;
          // A form of its own fields' entry names its own field (`key`), no table's.
          const next = Object.hasOwn(entry, "key") && !Object.hasOwn(entry, "field") ? { ...entry } : { ...entry, field: field(inner.form, entry.field, at) };
          for (const key of ["showIf", "required", "label"]) {
            if (next[key] !== undefined) next[key] = formula(next[key], inner, `${at}.${key}`);
          }
          return next;
        });
      }
      if (!rowParts) steps(item.do, scope, `${path}.do`);
      steps(item.onRowClick, inner, `${path}.onRowClick`);
      steps(item.onClick, inner, `${path}.onClick`);
      // A row's swipe and its Undo run on the row; a quick-add box's Enter on the page (D-165).
      if (isObject(item.swipe) && !rowParts) for (const key of ["do", "undo"]) steps(item.swipe[key], inner, `${path}.swipe.${key}`);
      steps(item.onEnter, scope, `${path}.onEnter`);
      steps(item.onSave, scope, `${path}.onSave`); // a box saving one stored value
      listOf(item.rowActions).forEach((child, index) => node(child, inner, `${path}.rowActions[${index}]`));
      listOf(item.buttons).forEach((child, index) => node(child, inner, `${path}.buttons[${index}]`));
      listOf(item.content).forEach((child, index) => node(child, scope, `${path}.content[${index}]`));
      listOf(item.tabs).forEach((tab, tabIndex) =>
        listOf(tab?.content).forEach((child, index) => node(child, scope, `${path}.tabs[${tabIndex}].content[${index}]`)));
    };
    listOf(screen.content).forEach((item, index) => node(item, { records }, `${base}.content[${index}]`));
  }
  // An app's tests name tables and fields in what they expect saved and what they start with (D-175): converted as the rest.
  const testRecords = (list, path) => listOf(list).forEach((entry, index) => {
    if (!isObject(entry) || typeof entry.table !== "string") return;
    const [converted, target] = tableRef(entry.table, `${path}[${index}].table`);
    entry.table = converted;
    if (isObject(entry.values)) {
      entry.values = Object.fromEntries(Object.entries(entry.values).map(([key, value]) => [field(target, key, `${path}[${index}].values.${key}`), value]));
    }
  });
  listOf(out.tests).forEach((test, index) => {
    if (!isObject(test)) return;
    testRecords(test.given, `tests[${index}].given`);
    testRecords(test.expect?.saved, `tests[${index}].expect.saved`);
    listOf(test.steps).forEach((step, place) => testRecords(step?.expect?.saved, `tests[${index}].steps[${place}].expect.saved`));
  });
  // Visitor access names tables, an owner field, a rows formula over the table's fields and lists
  // of fields; the earlier visitor rules, a read formula instead.
  if (out.public?.tables && typeof out.public.tables === "object") {
    out.public.tables = Object.fromEntries(Object.entries(out.public.tables).map(([key, rule]) => {
      const path = `public.tables.${key}`;
      const [converted, tableId] = tableRef(key, path);
      const next = { ...rule };
      if (next.owner) next.owner = field(tableId, next.owner, `${path}.owner`);
      if (isFormula(next.read)) next.read = formula(next.read, { bareTable: tableId }, `${path}.read`);
      if (isFormula(next.rows)) next.rows = formula(next.rows, { bareTable: tableId }, `${path}.rows`);
      for (const list of ["read", "write"]) {
        if (Array.isArray(next[list])) next[list] = next[list].map((name, index) => field(tableId, name, `${path}.${list}[${index}]`));
      }
      return [converted, next];
    }));
  }
  return { definition: out, errors };
}

export function closest(name, options) {
  let best = null;
  let bestDistance = 3;
  for (const option of options) {
    const distance = levenshtein(String(name), option);
    if (distance < bestDistance) [best, bestDistance] = [option, distance];
  }
  return best ? ` Did you mean "${best}"?` : "";
}

function levenshtein(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const current = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return row[b.length];
}

/** Names → ids, for saving. Only live tables and fields can be named. */
export function toIds(definition, tables) {
  const live = tables.filter((table) => !table.obsolete);
  const byKey = new Map(live.map((table) => [table.key, table]));
  const byId = new Map(tables.map((table) => [table.id, table]));
  return convertDefinition(definition, {
    convertTable: (name) => byKey.get(name)?.id ?? null,
    idOf: (_name, id) => id,
    unknownTable: (name) => `there is no table "${name}".${closest(name, byKey.keys())}`,
    unknownField: (id, name) =>
      `${byId.get(id)?.key ?? "that table"} has no field "${name}".${byId.get(id) ? suggestField(byId.get(id), name) : ""}`,
    field: (tableId, name) => {
      const table = byId.get(tableId);
      if (!table) return name;
      const found = table.fields.find((field) => !field.obsolete && field.key === name);
      return found ? found.id : null;
    }
  });
}

/**
 * Ids → current names, for the Builder and the screens. Unknown ids stay as they are, so a
 * screen part pointing at a removed field is simply skipped when it runs.
 */
export function toNames(definition, tables) {
  const byId = new Map(tables.map((table) => [table.id, table]));
  return convertDefinition(definition, {
    convertTable: (id) => byId.get(id)?.key ?? id,
    idOf: (id) => id,
    unknownTable: () => "",
    unknownField: () => "",
    field: (tableId, id) => {
      const field = byId.get(tableId)?.fields.find((entry) => entry.id === id);
      return field && !field.obsolete ? field.key : id;
    }
  }).definition;
}

function suggestField(table, name) {
  return closest(name, table.fields.filter((field) => !field.obsolete).map((field) => field.key));
}

/**
 * A hand-off step names its bot by id when stored and by name when shown, so renaming a bot never
 * touches an app. `convert` returns the other form, or null when there is no such bot.
 */
export function mapBots(definition, convert) {
  const errors = [];
  const out = ownCopy(definition || {});
  const walk = (value, path) => {
    if (Array.isArray(value)) return value.forEach((item, index) => walk(item, `${path}[${index}]`));
    if (!value || typeof value !== "object") return;
    if (value.askBot && typeof value.askBot === "object") {
      const converted = convert(value.askBot.bot);
      if (converted === null) {
        errors.push({ path: `${path}.askBot.bot`, message: `There's no bot called "${value.askBot.bot}" in this home.` });
      } else {
        value.askBot.bot = converted;
      }
    }
    for (const [key, child] of Object.entries(value)) if (key !== "askBot") walk(child, path ? `${path}.${key}` : key);
  };
  walk(out.screens, "screens");
  return { definition: out, errors };
}

/** The views a definition's screens name (by id when stored, by key when shown), as mapViews finds them, copying nothing. */
export function viewsIn(definition) {
  const found = new Set();
  const walk = (value) => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!value || typeof value !== "object") return;
    if (value.type === "view" && typeof value.view === "string") found.add(value.view);
    if (value.copiedFrom?.view) found.add(value.copiedFrom.view);
    Object.values(value).forEach(walk);
  };
  walk(definition?.screens);
  return found;
}

/**
 * A view part names its view by id when stored and by key when shown, and so does a copy's
 * `copiedFrom` (D-55), so a view's new title never touches an app. `convert` returns the other form,
 * or null when there is no such view: a shared part keeps what it had, for the save check or the
 * browser's placeholder; a copy stays, without an original.
 */
export function mapViews(definition, convert) {
  const out = ownCopy(definition || {});
  const walk = (value) => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!value || typeof value !== "object") return;
    if (value.type === "view" && typeof value.view === "string") value.view = convert(value.view) ?? value.view;
    if (value.copiedFrom?.view) value.copiedFrom.view = convert(value.copiedFrom.view);
    Object.values(value).forEach(walk);
  };
  walk(out.screens);
  return out;
}
