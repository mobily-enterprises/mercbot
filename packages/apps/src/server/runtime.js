import {
  ME,
  VISITOR,
  celSchema,
  evaluateFormula,
  formulaValue,
  isFixedFormula,
  isFileField,
  isFormula,
  jsonValue,
  periodLabel,
  plainValue
} from "../shared/formulas.js";
import { pageParamOf } from "../shared/check.js";
import { DATA_REFERENCE, formFieldKey } from "../shared/definitions.js";
import { isFixedPreset } from "../shared/visitorAccess.js";
import { withPresets } from "./visitorAccess.js";
import { expandLines } from "../shared/lines.js";
import { isBoard, movedValues } from "../shared/boards.js";
import { SHOWN_RECORDS, checkboxUndo, fromScript, pickedAnswer, scriptAnswer, scriptRowRefusal } from "../shared/listParts.js";
import { sendOnSubmit } from "./submitSends.js";
import { stateHolds, stateStart, stateType, wordsOf } from "../shared/screenState.js";
import { PAGE_MAX, calculate, calculatedFormulas, dataOnly, isCalculated, isWorkedOut, limitProblem, storedFieldIds, withNamedFormulas } from "../shared/index.js";
import { NeedsAttention, calculatedOrder, compileWhere, planToIds } from "../shared/where.js";
import { bothWhere } from "./sqlPlan.js";
import { GateError, cleanValueOf } from "./validate.js";

// Running screens (D-35). The server is in charge: the browser names a screen and a query or a
// button, and the server runs only what the stored app version says, through the data gate. A
// draft preview works on the draft's practice copy (D-71): its buttons save, change and run
// scripts there as the live app would, while anything that leaves the app (a bot's task, a web
// call that changes something) is only reported. Screens are forgiving: a query that touches a
// removed field fails closed (no records, a note) instead of showing too much.
const DATA_STEPS = new Set(["create", "update", "markObsolete"]);
const PAGE_SIZE = 100;
const DAY_TEXT = /^\d{4}-\d{2}-\d{2}$/u;
// A step refused on a row a script or a totals query worked out (scriptRowRefusal), in the person's words.
const WORKED_OUT_ROW = "That row is worked out, not a record of its own, so this button can't change it: ask the Builder to fix the button.";
// Totals worked out from too many records (periodTotals.js, calculatedTotals.js): their words tell the Builder what to
// filter, which a person viewing the screen can't; they're told who can. A bot (the Builder trying a screen) keeps them.
const TOO_MANY_TOTALS = new Set(["apps_period_too_long", "apps_calculated_totals_too_many"]);
const TOO_MANY_FOR_A_VIEWER = "These totals cover too many records to work out here: ask the Builder to narrow them down.";
/** A screen query's failure as the one viewing it reads it: totals too many to work out in a person's words, else as it is. */
const asViewerReads = (error, ctx) => (TOO_MANY_TOTALS.has(error?.code) && ctx.actor?.type !== "bot"
  ? new GateError(error.statusCode, TOO_MANY_FOR_A_VIEWER, { code: error.code, params: error.params })
  : error);
// A calendar and a timeline ask for at most this many windows of days (one each, on one query).
const WINDOWS_MAX = 4;

const live = (table) => table.fields.filter((field) => !field.obsolete);

/**
 * A form's `valid` and `changed` as the browser's form works them out (AppForm.vue) from what it holds: `values` given
 * (by field name) over its record's (`current`, as formulas read it; null for a new one). Valid: every field it shows
 * (its showIf) filled when required (the field's own or its entry's formula) and of its type and limits, a new record's
 * fields starting at its buttons' presets as the browser starts them (D-231); changed: a value given that isn't the record's.
 * @param {object} formNode
 * @param {object} table
 * @param {Record<string, unknown> | null} current
 * @param {Record<string, unknown>} values
 * @param {(setting: unknown) => unknown} evaluate the press's formulas, the form's record in scope
 * @param {Record<string, string>} [picked] files chosen for its file and picture fields, by name (pickedFiles): filled
 */
function formAsShown(formNode, table, current, values, evaluate, picked = {}) {
  const blank = (value) => value === "" || value === null || value === undefined || Object.is(value, -0) || (Array.isArray(value) && !value.length);
  const fieldOf = (entry) => live(table).find((field) => field.key === formFieldKey(entry));
  const entries = (formNode.fields || []).map((entry) => ({ entry, field: fieldOf(entry) })).filter(({ field }) => field);
  const problem = ({ entry, field }) => {
    if (isWorkedOut(field) || Object.hasOwn(picked, field.key)) return false;
    const given = Object.hasOwn(values, field.key);
    const value = given ? values[field.key] : current ? current[field.key] : presetOf(formNode, field, evaluate);
    const required = field.options?.required || (typeof entry === "object" && entry?.required !== undefined && evaluate(entry.required) === true);
    if (required && blank(value)) return true;
    if (!given || blank(value)) return false;
    try {
      return Boolean(limitProblem(field, cleanValueOf(field, value)));
    } catch {
      return true;
    }
  };
  const shown = ({ entry }) => typeof entry !== "object" || entry?.showIf === undefined || evaluate(entry.showIf) === true;
  const valid = entries.filter(shown).every((item) => !problem(item));
  const was = (key) => String(blank(current?.[key]) ? "" : current[key]);
  const changed = entries.some(({ field }) => Object.hasOwn(values, field.key) && String(values[field.key] ?? "") !== was(field.key));
  return { valid, changed };
}

/**
 * A tryout's or a test's form values with the files it chose taken out (D-175): a text for a file or picture field the
 * form shows is a file of that name chosen, as the browser's form holds one until the record exists (AppForm.vue). The
 * form's formulas see it by its name and it fills the field; it is never a value saved, as only an upload stores a file.
 * @param {object[]} fields the form's fields that can be written through it
 * @param {Record<string, unknown>} values
 * @returns {{ formValues: Record<string, unknown>, picked: Record<string, string> }}
 */
function pickedFiles(fields, values) {
  const formValues = { ...values };
  const picked = {};
  for (const field of fields.filter((entry) => isFileField(entry) && typeof values[entry.key] === "string" && values[entry.key].trim())) {
    picked[field.key] = values[field.key].trim();
    delete formValues[field.key];
  }
  return { formValues, picked };
}

/**
 * What a press's form holds: the values given for the fields it shows that can be written through it (a calculated one
 * only shows, D-78), the files a tryout or test chose (`asShown`, pickedFiles), and its record's fields by id, what it
 * was given over `current`'s (its record's, as formulas read it; null for a new one), a chosen file by its name.
 */
function formHolds(formNode, table, values, current, asShown) {
  const shown = new Set((formNode.fields || []).map(formFieldKey));
  const allowed = live(table).filter((field) => shown.has(field.key) && !isWorkedOut(field));
  const given = Object.fromEntries(
    allowed.filter((field) => Object.hasOwn(values || {}, field.key)).map((field) => [field.key, values[field.key]])
  );
  const { formValues, picked } = asShown ? pickedFiles(allowed, given) : { formValues: given, picked: {} };
  const held = { ...formValues, ...Object.fromEntries(Object.entries(picked).map(([key, name]) => [key, { name }])) };
  const merged = Object.fromEntries(
    live(table).map((field) => [field.id, Object.hasOwn(held, field.key) ? held[field.key] : current?.[field.key]])
  );
  return { formValues, picked, merged };
}

/** The attaches a tryout's or test's created record would get, as the browser puts its chosen files on (pickedFiles). */
const attachesOf = (picked, files) => files.filter((key) => Object.hasOwn(picked, key)).map((key) => `attach ${picked[key]} as its ${key}`);

/** A new record's form field's start (AppForm.vue presets): its buttons' create presets, a link's left out; else empty. */
function presetOf(formNode, field, evaluate) {
  if (field.type === "link") return undefined;
  const flat = (list) => (Array.isArray(list) ? list : [])
    .flatMap((step) => (step?.if ? [...flat(step.if.then), ...flat(step.if.else)] : [step]));
  const adding = (formNode.buttons || []).flatMap((button) => flat(button?.do))
    .filter((step) => step?.create?.table === formNode.table && step.create.values === "=form.values")
    .filter((step) => Object.hasOwn(step.create.preset || {}, field.key));
  return adding.length ? evaluate(adding.at(-1).create.preset[field.key]) : undefined;
}

/**
 * Whether the button whose steps a press runs (`owner`) is turned off as the screen shows it: its `disabled`, with its
 * form's valid and changed worked out (formAsShown) into `scope.form`. A formula the press can't work out (a list's rows
 * aren't read for a press) leaves it on.
 */
function buttonOff(owner, formNode, scope, table, formValues, evaluate, picked) {
  if (!isFormula(owner?.disabled)) return false;
  try {
    if (formNode && scope.form && table) {
      const current = formNode.table ? null : scope.data[DATA_REFERENCE.exec(formNode.record)[1]];
      Object.assign(scope.form, formAsShown(formNode, table, current, formValues, evaluate, picked));
    }
    return evaluate(owner.disabled) === true;
  } catch {
    return false;
  }
}

/** Records as formulas see them: by field name, empty values typed, links as their id. */
export function formulaRecord(table, record) {
  if (!record) return null;
  const out = { id: String(record.id) };
  for (const field of live(table)) out[field.key] = formulaValue(field, record[field.id]);
  return out;
}

/**
 * Records as screens get them: by field name, links as { id, label, obsolete }. Only the fields the
 * gate gave: a visitor's records hold only what they may read.
 */
function screenRecord(table, record) {
  const out = { id: String(record.id), obsolete: Boolean(record.obsolete) };
  for (const field of live(table)) if (Object.hasOwn(record, field.id)) out[field.key] = record[field.id] ?? null;
  return out;
}

/**
 * How many of a list's pages, from `pageNumber` on, one read takes (D-35): those it shows after Show more (`pages`), at
 * most PAGE_MAX records, so a list read again (a live update, a press) costs one read, not one a page. A read by page
 * number starts at a multiple of its own size, so a span that wouldn't is made smaller; the browser asks for the pages
 * past it after.
 */
export function pageSpan(size, pageNumber, pages) {
  let span = Math.max(1, Math.min(Math.trunc(Number(pages)) || 1, Math.floor(PAGE_MAX / size) || 1));
  while (span > 1 && (pageNumber - 1) % span) span -= 1;
  return span;
}

const dayAfter = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * The days a calendar or a timeline shows (D-140), as a where on its query's records, so it reads the records it
 * places, not the query's first page: `windows` are `{ date, from, to }` (a calendar's date field) or
 * `{ start, end, from, to }` (a timeline's, `end` optional), by field names, the days YYYY-MM-DD; a record shows in any
 * of them. A date and time is placed by its day in the home's time zone, at most 14 hours from UTC's, so its window
 * is a day wider either side (the browser places each by its day). Null when a window names no date field of the
 * table: the query reads as it would without one.
 */
export function windowWhere(table, windows) {
  if (!Array.isArray(windows) || !windows.length || windows.length > WINDOWS_MAX) return null;
  const dated = (key) => table.fields.find((field) =>
    !field.obsolete && field.key === key && ["date", "datetime"].includes(field.type) && !isCalculated(field));
  const compare = (field, op, value) => ({ kind: "compare", op, field: { name: field.id, lower: false }, value: JSON.stringify(value) });
  const onOrAfter = (field, day) => compare(field, ">=", field.type === "datetime" ? dayAfter(day, -1) : day);
  const onOrBefore = (field, day) => (field.type === "datetime" ? compare(field, "<", dayAfter(day, 2)) : compare(field, "<=", day));
  const items = [];
  for (const window of windows) {
    if (!DAY_TEXT.test(String(window?.from)) || !DAY_TEXT.test(String(window?.to)) || window.from > window.to) return null;
    const first = dated(window.date ?? window.start);
    const last = window.end ? dated(window.end) : null;
    if (!first || (window.end && !last)) return null;
    if (!last) {
      items.push({ kind: "and", items: [onOrAfter(first, window.from), onOrBefore(first, window.to)] });
      continue;
    }
    // A bar starts by the last day and ends on or after the first; one without an end is its start's day alone.
    const unended = { kind: "and", items: [compare(last, "=", ""), onOrAfter(first, window.from)] };
    const crosses = { kind: "or", items: [onOrAfter(last, window.from), unended] };
    items.push({ kind: "and", items: [onOrBefore(first, window.to), crosses] });
  }
  return { plan: items.length === 1 ? items[0] : { kind: "or", items }, variables: {}, values: {} };
}

/** A script's input: each setting (a value or a formula) worked out, as plain JSON. */
const scriptInput = (settings, evaluate) =>
  jsonValue(Object.fromEntries(Object.entries(settings || {}).map(([key, value]) => [key, evaluate(value)])));

/** What a button's script may ask for: a message, another screen of the app, a dialog. */
function scriptEffects(result, screens) {
  const effects = [];
  if (!result || typeof result !== "object") return effects;
  if (result.notify) effects.push({ notify: String(result.notify).slice(0, 500) });
  // A celebration a script works out (D-145): its words, from what only the script knows (the person's own score).
  if (result.celebrate) effects.push({ celebrate: String(result.celebrate).slice(0, 500) });
  if (result.go?.screen && screens?.[result.go.screen]) {
    effects.push({
      go: {
        screen: result.go.screen,
        params: Object.fromEntries(Object.entries(result.go.params || {}).map(([key, value]) => [key, String(value ?? "")]))
      }
    });
  }
  if (typeof result.openDialog === "string") effects.push({ openDialog: result.openDialog });
  // A refusal the script says (`keepDialog: true`, e.g. a calendar that didn't take a change): the button's dialog stays
  // open with what was typed, whatever its closeDialog step says (the page's carriedEffects, appRuntime.js).
  if (result.keepDialog === true) effects.push({ keepDialog: true });
  return effects;
}

/**
 * What a script run carries from its screen: a visitor's access, so the gate holds its reads and
 * writes to it, or a draft preview's practice copy, so it works there; and a bot's chat's readers, so
 * it reaches only the private tables they all may read (D-112).
 */
function reachOf(ctx) {
  const own = ctx.visitor ? { visitor: ctx.visitor, access: ctx.access } : ctx.practice ? { practice: ctx.practice } : null;
  const read = ctx.chatReaders ? { ...own, chatReaders: ctx.chatReaders } : own;
  // What its operation reads once (operationMemo.js: an app's test run) is read once for its scripts too.
  return ctx.memo ? { ...read, memo: ctx.memo } : read;
}

// A visitor's page reads `visitor`; a member's reads `me`, who they are in the home.
const withVisitor = (page, visitor, actor = null) => {
  if (visitor) return { variables: { ...page.variables, visitor: VISITOR }, values: { ...page.values, visitor } };
  const me = { id: String(actor?.type === "person" ? actor.id : ""), name: String(actor?.name || "") };
  return { variables: { ...page.variables, me: ME }, values: { ...page.values, me } };
};

// The kinds of field a list's search box looks in.
const SEARCHED = new Set(["text", "email", "phone", "choice", "longtext", "url"]);

/** A list's search box: every stored text field holds the words, case-insensitively, as the Data tab's search; or null. */
function listSearch(table, search) {
  const q = String(search || "").trim().toLowerCase().slice(0, 100);
  const fields = table.fields.filter((field) => !field.obsolete && SEARCHED.has(field.type) && !isCalculated(field));
  if (!q || !fields.length) return null;
  return {
    plan: { kind: "or", items: fields.map((field) => ({ kind: "like", mode: "contains", field: { name: field.id, lower: true }, value: "search.q" })) },
    variables: { search: { q: "string" } },
    values: { search: { q } }
  };
}

/**
 * The records a saved test's row may be (D-175: `{ "name": "Milk" }`, by field names), as a where the database narrows by,
 * or null: a text field holding the text without case or the spaces round it, a number or yes/no field the number or
 * yes/no, a record's id. It may hold more than the row's (an empty number reads as 0, an empty yes/no as No), and leaves
 * out what it can't say (a link's title, a person, an empty value), so the caller checks the rows it reads (sameValue).
 */
function rowWhere(table, row) {
  const stored = storedFieldIds(table);
  const items = [];
  const values = {};
  for (const [key, wanted] of Object.entries(row && typeof row === "object" ? row : {})) {
    const field = live(table).find((entry) => entry.key === key && stored.get(key));
    const named = (value, target) => {
      const name = `v${items.length}`;
      values[name] = value;
      items.push({ kind: "compare", op: "=", field: target, value: `testRow.${name}` });
    };
    if (key === "id" && ["string", "number"].includes(typeof wanted)) named(String(wanted), { name: "id", lower: false });
    else if (field && SEARCHED.has(field.type) && typeof wanted === "string" && wanted.trim()) named(wanted.trim(), { name: field.id, lower: true, trim: true });
    else if (field && ["number", "money"].includes(field.type) && typeof wanted === "number" && Number.isFinite(wanted)) named(wanted, { name: field.id, lower: false });
    else if (field?.type === "yesno" && typeof wanted === "boolean") named(wanted, { name: field.id, lower: false });
  }
  if (!items.length) return null;
  return { plan: items.length === 1 ? items[0] : { kind: "and", items }, variables: { testRow: "dyn" }, values: { testRow: values } };
}

/**
 * A create step's presets (values the app sets, fixed or like "=today()") that apply over what its form sent (D-231):
 * a field the person's add form shows starts at its preset and keeps what they typed there, so only a field they left
 * empty, or one the form doesn't show, takes it. `typed` is the form's values on a member's add form, else {}: on a
 * public form every preset wins over anything sent, a fixed one written past the visitor fence (D-66, amended
 * 2026-12-02), so the visitor rules never list it in write and no visitor's request sets it; a page's param
 * ("=params.id") is still held to them.
 */
const presetsOver = (typed, presets) => Object.fromEntries(Object.entries(presets).filter(([key]) => [null, undefined, ""].includes(typed[key])));

/**
 * The records a group of data steps updates (the row, a single-record query), read again in its transaction under their
 * locks, into `scope`: a change worked out from the record (Stock's "=row.quantity - 1") starts from it as it is now, so
 * two presses at once each count, the second from what the first wrote. A visitor's update sets only what their form
 * holds (`=form.values`), never from the record, so the caller reads none for them.
 * @param {import("./types.js").DataGate} gate
 * @param {object} actx the action's gate ctx
 * @param {object[]} group the data steps
 * @param {{ referenced: Function, scope: object, txOptions: object }} at the step's records, the formulas' scope and the
 *   group's transaction
 */
async function readLocked(gate, actx, group, { referenced, scope, txOptions }) {
  const references = new Set(group.filter((step) => step.update).map((step) => String(step.update.record)));
  for (const reference of references) {
    const target = referenced(reference);
    if (!target?.id) continue;
    const record = formulaRecord(target.table, await gate.get(actx, target.table.id, target.id, { txOptions, lock: true }));
    if (reference === "=row") scope.row = record;
    else scope.data[DATA_REFERENCE.exec(reference)[1]] = record;
  }
}

/**
 * A screen query a script answers (`scripts`, the scripts feature): its own run, or a list picked from another entry's run
 * (`of`), which runs that entry's script; the browser asks once for all the lists it picks from it (appRuntime.js), and a
 * test or a bot asking for one alone has it run here.
 */
async function scriptQuery(scripts, ctx, loaded, page, query) {
  const source = query.of !== undefined ? loaded.screen.data?.[query.of] : query;
  if (typeof source?.script !== "string") return { needsAttention: true, records: [] };
  const input = scriptInput(source.input, (value) =>
    isFormula(value) ? evaluateFormula(page.variables, value, page.values, loaded.functions) : value);
  const via = { kind: ctx.via?.kind || "screen", screen: ctx.via?.screen };
  const answered = await scripts.runNamed("source", loaded.app.id, source.script, input, via, reachOf(ctx), ctx.options);
  return query.of !== undefined ? pickedAnswer(answered, query.pick) : scriptAnswer(answered);
}

/**
 * Refuses pressing a row's button (`path`, inside the row's part `tableNode`; `owner`, the button) its showIf hides on
 * that row, or a part holding it there: it isn't on the screen (trial.js refuses the screen's own; a row's depends on the
 * row). A showIf the press can't work out (a list it doesn't read) leaves it shown.
 */
function refuseHiddenOnRow(screen, path, tableNode, owner, evaluate) {
  const inside = [];
  let node = screen;
  for (const part of String(path || "").split("/").filter(Boolean)) {
    if (node === null || typeof node !== "object") break;
    if (inside.length || node === tableNode) inside.push(node);
    node = Array.isArray(node) ? node[Number(part)] : node[part];
  }
  const hidden = inside.slice(1).some((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry) || entry.showIf === undefined) return false;
    try {
      return evaluate(entry.showIf) !== true;
    } catch {
      return false;
    }
  });
  if (hidden) {
    const label = owner?.label ?? path;
    throw new GateError(409, `"${label}" isn't on the screen right now (its showIf hides it), so it can't be pressed.`, { code: "apps_button_hidden" });
  }
}

/** A record a create step made, as its form's sends read it (D-137): a visitor's own is theirs, kept as their email. */
function savedValues(actx, table, input) {
  const owner = actx.visitor ? live(table).find((field) => field.id === actx.access?.tables?.get(table.id)?.owner) : null;
  return owner ? { ...input, [owner.key]: actx.visitor.signedIn ? actx.visitor.email : null } : input;
}

/**
 * Running an app's screens: their queries and their buttons' actions (see above).
 * @param {object} dependencies
 * @param {import("./types.js").AppStore} dependencies.apps
 * @param {import("./types.js").DataGate} dependencies.gate
 * @param {import("./types.js").Scripts} dependencies.scripts
 * @param {import("./types.js").Practices} dependencies.practices
 */
export function createRuntime({ apps, gate, scripts, practices }) {
  /** The app as a screen runs it, as apps.get answers it with `botNames: false` and `running: true`. */
  const appFor = (slug, version, options) => apps.get(slug, { version: version === "draft" ? "draft" : "live", botNames: false, running: true }, options);
  /** The app's named formulas and script functions, callable from its formulas. */
  const functionsOf = async (loaded, version, options) =>
    withNamedFormulas(loaded.definition?.formulas, await scripts.functionsFor(loaded.app.id, options, { draft: version === "draft" }));
  /** The practice copy a member's draft call works on (D-71): a saved test's own (D-175), else the draft's; or null. */
  const practiceOf = async (ctx, version, loaded) => (!ctx.visitor && version === "draft" && loaded.version?.draft
    ? (ctx.testCopy ? ctx.testCopy.practice() : await practices.of(loaded.app, loaded.version.id, ctx.options))
    : null);

  /**
   * A screen of the app; `given` is the app as apps.get answered it with `botNames: false`, when the caller has it, or
   * as `prepared` answered it, with its functions and practice copy.
   */
  async function load(slug, version, screenKey, options, given = null) {
    const loaded = given ?? (await appFor(slug, version, options));
    // A screen runs as its line items stand for (lines.js), as the browser draws it.
    const screen = expandLines(loaded.definition?.screens?.[screenKey]);
    if (!screen) throw new GateError(404, "That screen doesn't exist.", { code: "apps_screen_not_found" });
    const tables = loaded.tables.filter((table) => !table.obsolete);
    const tableNamed = (name) => tables.find((table) => table.key === name);
    const functions = "functions" in loaded ? loaded.functions : await functionsOf(loaded, version, options);
    return { ...loaded, screen, tableNamed, functions };
  }

  /** The app (`version`) loaded once, with its functions and practice copy, for many queries' `loaded` (the Builder's check). */
  async function prepared(ctx, slug, version) {
    const loaded = await appFor(slug, version, ctx.options);
    const [functions, practice] = await Promise.all([functionsOf(loaded, version, ctx.options), practiceOf(ctx, version, loaded)]);
    return { ...loaded, functions, practice };
  }

  /** Page values come from the browser; only declared ones, of the declared type, are used (a list of texts, a list's). */
  function pageValues(screen, state, params) {
    const types = Object.fromEntries(Object.entries(screen.state || {}).map(([name, def]) => [name, stateType(def)]));
    const cleanState = Object.fromEntries(
      Object.entries(screen.state || {}).map(([name, def]) => [name, stateHolds(def, state?.[name]) ? state[name] : stateStart(def)])
    );
    const cleanParams = Object.fromEntries(Object.keys(screen.params || {}).map((name) => [name, String(params?.[name] ?? "")]));
    return {
      variables: { state: types, params: Object.fromEntries(Object.keys(cleanParams).map((name) => [name, "string"])) },
      values: { state: cleanState, params: cleanParams }
    };
  }

  /** Grouped by a link, each group is named by the linked record's title (at most 100 groups, read together). */
  async function labelLinked(ctx, table, groupBy, totals) {
    const linkField = table.fields.find((field) => field.id === groupBy && field.type === "link");
    if (!linkField) return;
    const keys = totals.map((item) => item.key).filter(Boolean);
    const [linked, target] = keys.length
      ? await Promise.all([
        gate.getMany(ctx, linkField.options?.target, keys),
        gate.tableFor(linkField.options?.target, ctx.options).then(({ table: found }) => found)
      ]).catch(() => [new Map(), null])
      : [new Map(), null];
    for (const item of totals) {
      const record = item.key ? linked.get(String(item.key)) : null;
      item.label = record ? String(record[target.titleFieldId] ?? `#${item.key}`) : item.key ? `#${item.key}` : null;
    }
  }

  /**
   * A grouped query's `every` (D-164): how often each group runs out, worked out in the database, as its `totals`, and
   * `capped` when there were more groups than one answer holds.
   */
  async function everyData(ctx, table, query, where, keyToId) {
    const [groupBy, date] = [keyToId.get(query.groupBy), keyToId.get(query.every.date)];
    const amount = query.every.amount ? keyToId.get(query.every.amount) : null;
    if (!groupBy || !date || (query.every.amount && !amount)) throw new NeedsAttention();
    const { groups, capped } = await gate.every(ctx, table.id, { where, groupBy, date, amount });
    await labelLinked(ctx, table, groupBy, groups);
    return { totals: groups, ...(capped ? { capped: true } : {}) };
  }

  /**
   * A screen's query, through the data gate, which holds a visitor (`ctx.visitor`, with `ctx.access`)
   * to the app's visitor access (D-66); a data script's reads and writes are held to it too.
   */
  async function runQuery(ctx, loaded, page, name, pageNumber = 1, { sort: sortAsked = "", search = "", pages = 1, windows = null, testRow = null } = {}) {
    const query = loaded.screen.data?.[name];
    if (!query) throw new GateError(404, "That query isn't part of this screen.", { code: "apps_query_not_found" });
    if (fromScript(query)) return scriptQuery(scripts, ctx, loaded, page, query);
    const table = loaded.tableNamed(query.record || query.from);
    if (!table) return { needsAttention: true, records: [] };
    if (query.record) {
      const id = plainValue(evaluateFormula(page.variables, query.id, page.values, loaded.functions));
      if (!id) return { record: null };
      const record = await gate.get(ctx, table.id, String(id), { includeObsolete: !ctx.visitor }).catch((error) => {
        if (error.statusCode === 404) return null;
        throw error;
      });
      return { record: record ? screenRecord(table, record) : null };
    }
    // Filters, groups and sorts run in the database, on stored fields; a sum or average may be of a calculated one (D-78).
    const keyToId = storedFieldIds(table);
    const measured = new Map(live(table).map((field) => [field.key, field.id]));
    let where = null;
    try {
      if (query.where) {
        where = {
          // A record's own id is matched too (D-166), such as the records picked in a screen value.
          plan: planToIds(
            compileWhere({ ...celSchema(table), ...page.variables }, query.where, { calculated: calculatedFormulas(table) }),
            new Map([...keyToId, ["id", "id"]])
          ),
          variables: page.variables,
          values: page.values
        };
      }
      if (query.groupBy && query.every) return await everyData(ctx, table, query, where, keyToId);
      if (query.groupBy) {
        const groupBy = keyToId.get(query.groupBy);
        const measureField = query.sum || query.avg;
        if (!groupBy || (measureField && !measured.get(measureField))) throw new NeedsAttention();
        const measure = query.sum ? "sum" : query.avg ? "avg" : "count";
        const field = measureField ? measured.get(measureField) : null;
        // At most 100 groups, `capped` when there were more, which the part says (D-164, amended 2026-12-12).
        const { totals, capped } = await gate.totalsListed(ctx, table.id, { where, groupBy, by: query.by ?? null, measure, field });
        // Grouped by a period, each group is named by it, in key order (the first day of each).
        if (query.by) {
          totals.sort((a, b) => String(a.key ?? "").localeCompare(String(b.key ?? "")));
          for (const item of totals) item.label = periodLabel(query.by, item.key);
        }
        await labelLinked(ctx, table, groupBy, totals);
        const answer = { totals, ...(capped ? { capped: true } : {}) };
        if (!query.grandTotal) return answer;
        return { ...answer, grandTotal: await gate.grandTotal(ctx, table.id, { where, measure, field }) };
      }
    } catch (error) {
      if (error instanceof NeedsAttention) return { needsAttention: true, records: [] };
      throw asViewerReads(error, ctx);
    }
    // The person's own sort of a list (a column's stored field, or a calculated number worked out in the database,
    // "-" for descending) wins over the screen's.
    const orderOf = (key) => {
      if (keyToId.get(key)) return { field: keyToId.get(key) };
      const calculatedField = table.fields.find((field) => !field.obsolete && field.key === key && isCalculated(field));
      const expr = calculatedField && ["number", "money"].includes(calculatedField.type)
        ? calculatedOrder(calculatedField, celSchema(table), calculatedFormulas(table), keyToId)
        : null;
      return expr ? { expr } : null;
    };
    const asked = String(sortAsked || "");
    const sortBy = asked && orderOf(asked.replace(/^-/u, "")) ? asked : query.sort || "";
    const order = sortBy ? orderOf(sortBy.replace(/^-/u, "")) : null;
    const sort = order ? [{ ...order, desc: sortBy.startsWith("-") }] : [];
    // A calendar's or timeline's days narrow it before its page, so the records it places are those it reads; a saved
    // test's row (`testRow`, trial.js) too, so the row is found wherever it is among them.
    const filter = [listSearch(table, search), windowWhere(table, windows), testRow && rowWhere(table, testRow)].reduce(bothWhere, where);
    const size = query.limit ?? PAGE_SIZE;
    const span = pageSpan(size, pageNumber, pages);
    const read = { where: filter, sort, page: { size: size * span, number: (pageNumber - 1) / span + 1 } };
    const result = await gate.read(ctx, table.id, read);
    const records = result.records.map((record) => screenRecord(table, record));
    return { records, page: { size, number: pageNumber, pages: span }, total: result.total };
  }

  /**
   * The screen a query or button runs on, and how its changes are audited. A visitor
   * (`ctx.visitor`) only ever reaches the live version's public screens; the public routes hand on the
   * live version they read (`given`). A draft's preview (a member's, never a visitor's) works on the
   * draft's practice copy (`practice`).
   */
  async function screenFor(ctx, slug, version, screenKey, given = null) {
    const loaded = await load(slug, ctx.visitor ? "live" : version, screenKey, ctx.options, given);
    if (ctx.visitor && loaded.screen.public !== true) {
      throw new GateError(404, "That screen doesn't exist.", { code: "apps_screen_not_found" });
    }
    // A saved test's own copy (D-175) is handed in by the runner; any other draft call works on the draft's.
    const practice = given && "practice" in given ? given.practice : await practiceOf(ctx, version, loaded);
    const via = { kind: ctx.visitor ? "public" : "screen", appId: loaded.app.id, screen: screenKey };
    return { loaded, actx: { ...ctx, via, ...(practice ? { practice } : {}) } };
  }

  /** A screen query's records (runQuery); `testRow`, a saved test's row from trial.js (never a route), narrows them. */
  async function query(ctx, request) {
    const { slug, version, screen: screenKey, query: name, state, params, page: pageNumber, sort, search, loaded = null } = request;
    const { pages, windows, testRow = null } = request;
    const { loaded: app, actx } = await screenFor(ctx, slug, version, screenKey, loaded);
    const page = withVisitor(pageValues(app.screen, state, params), ctx.visitor, ctx.actor);
    return runQuery(actx, app, page, name, Math.max(1, Math.trunc(Number(pageNumber)) || 1), { sort, search, pages, windows, testRow });
  }

  /**
   * A script's row as its steps read it (D-166): the fields the browser sent, plain values only (a text cut at 2,000
   * characters), at most 50 of them; anything else isn't a row.
   */
  function scriptRowValues(row) {
    if (!row || typeof row !== "object" || Array.isArray(row)) throw new GateError(400, "Which row?", { code: "apps_form_row_missing" });
    const plain = Object.entries(row)
      .filter(([key, value]) => /^[A-Za-z_][A-Za-z0-9_]{0,63}$/u.test(key) && (value === null || ["string", "number", "boolean"].includes(typeof value)))
      .slice(0, 50)
      .map(([key, value]) => [key, typeof value === "string" ? value.slice(0, 2000) : typeof value === "number" && !Number.isFinite(value) ? null : value]);
    return Object.fromEntries(plain);
  }

  /** The part a path points at ("content/1"), or undefined. */
  function nodeAt(screen, path) {
    let node = screen;
    for (const part of String(path || "").split("/").filter(Boolean)) node = Array.isArray(node) ? node[Number(part)] : node?.[part];
    return node;
  }

  /**
   * Finds the steps a path points at ("content/1/buttons/0/do"), with the table row and form
   * around them. Only `do`, `onRowClick` and a card's `onClick` lists can be run, and (D-165) a row's swipe and its
   * Undo ("content/1/swipe/do", "content/1/swipe/undo") and a quick-add box's Enter ("content/0/onEnter"), which
   * answers `entered`; and (D-167) a list's item's open ("content/0/onOpen"), its checkbox's tick and untick
   * ("content/0/leading/checkbox/do", ".../undo"), its trailing button's and menu's ("content/0/trailing/menu/1/do"), the
   * trailing button's Undo ("content/0/trailing/button/undo", D-171)
   * and a chip's tap ("content/0/do"), each on the row, as a table's are.
   */
  function stepsAt(screen, path) {
    const parts = String(path || "").split("/").filter(Boolean);
    let node = screen;
    let parent = null;
    let tableNode = null;
    let formNode = null;
    for (const part of parts) {
      if (node === null || typeof node !== "object") break;
      if (node.type === "table" || node.type === "list" || node.type === "chips" || SHOWN_RECORDS.has(node.type) || isBoard(node)) tableNode = node;
      if (node.type === "form") formNode = node;
      parent = node;
      node = Array.isArray(node) ? node[Number(part)] : Object.hasOwn(node, part) ? node[part] : undefined;
    }
    const last = parts.at(-1);
    // A checkbox without undo steps is unticked by setting back what its tick set (D-173, listParts.js checkboxUndo).
    if (node === undefined && tableNode?.type === "list" && last === "undo" && parts.at(-2) === "checkbox") node = checkboxUndo(parent);
    const entered = last === "onEnter" && parent?.type === "input";
    const listed = tableNode?.type === "table" || tableNode?.type === "list";
    const runnable = ["do", "onRowClick", "onClick"].includes(last) || entered ||
      (last === "undo" && parts.at(-2) === "swipe" && listed) ||
      (SHOWN_RECORDS.has(tableNode?.type) && last === "onOpen") ||
      (tableNode?.type === "list" && (last === "onOpen" || (last === "undo" && (parts.at(-2) === "checkbox" || (parts.at(-2) === "button" && parts.at(-3) === "trailing")))));
    if (!Array.isArray(node) || !runnable) {
      throw new GateError(404, "That isn't a button of this screen.", { code: "apps_button_not_found" });
    }
    return { steps: node, owner: parent, tableNode, formNode, entered };
  }

  /**
   * A visitor's action (`ctx.visitor`, D-35) runs on the live version and a public screen, and only
   * a public form's steps, whatever is stored; the gate holds what they read and write to the app's
   * visitor access (D-66). `pretend` runs it without writing anything (a caught spam bot sees what a
   * person would). A draft's action runs on its practice copy and answers `practice`: what it changed
   * there (`changes`, by field id), the bots' tasks it would send (`wouldSend`) and what its scripts
   * only pretended to send (`simulated`). With no draft to preview, it writes nothing (`dryRun`).
   */
  async function action(ctx, {
    slug, version, screen: screenKey, path, row: rowId = null, values, typed = "", state, params, pretend = false, loaded: given = null,
    asShown = false
  }) {
    const publicOnly = Boolean(ctx.visitor);
    const { loaded, actx } = await screenFor(ctx, slug, version, screenKey, given);
    if (loaded.app.kind === "view") throw new GateError(403, "A view only shows things.", { code: "apps_view_read_only" });
    const { practice = null } = actx;
    const dryRun = pretend || (!publicOnly && version === "draft" && !practice);
    const { screen } = loaded;
    const page = withVisitor(pageValues(screen, state, params), ctx.visitor, ctx.actor);
    const { steps, owner, tableNode, formNode, entered } = stepsAt(screen, path);
    // What a quick-add box's Enter adds (D-165): the typed text, as its steps read it, `input.value`.
    const text = entered ? String(typed ?? "").trim().slice(0, 500) : "";
    if (entered && !text) throw new GateError(400, "Type something to add first.", { code: "apps_input_empty" });
    if (publicOnly) {
      const screens = loaded.definition.screens;
      const allowed = (step) => {
        const [kind] = Object.keys(step || {});
        if (["notify", "celebrate", "openDialog", "closeDialog", "set"].includes(kind)) return true;
        if (kind === "if") return [...(step.if?.then || []), ...(step.if?.else || [])].every(allowed);
        if (kind === "go") return screens[step.go?.screen]?.public === true;
        if (kind === "create") {
          return (
            Boolean(formNode?.table) &&
            step.create.table === formNode.table &&
            step.create.values === "=form.values" &&
            Object.values(step.create.preset || {}).every(
              (value) => (!isFormula(value) || isFixedFormula(value) || pageParamOf(value, screen)) && (value === null || typeof value !== "object")
            )
          );
        }
        if (kind === "update") {
          return Boolean(formNode?.record) && step.update.record === formNode.record && step.update.set === "=form.values";
        }
        return false;
      };
      if (!steps.every(allowed)) {
        throw new GateError(403, "That isn't allowed on a public form.", { code: "apps_public_form_step_forbidden" });
      }
    }

    // What formulas can see: page values, this screen's single records, the row, the form.
    const variables = { ...page.variables, data: {}, ...(entered ? { input: { value: "string" } } : {}) };
    const scope = { ...page.values, data: {}, ...(entered ? { input: { value: text } } : {}) };
    const recordTables = {};
    // The screen's single records, read together: none waits for another.
    const singles = Object.entries(screen.data || {}).filter(([, query]) => query.record && loaded.tableNamed(query.record));
    const answers = await Promise.all(singles.map(([name]) => runQuery(actx, loaded, page, name)));
    const singleRecords = new Map(singles.map(([name], index) => [name, answers[index].record]));
    for (const [name, query] of Object.entries(screen.data || {})) {
      const table = loaded.tableNamed(query.record || query.from);
      if (query.record && table) {
        const record = singleRecords.get(name);
        variables.data[name] = celSchema(table);
        scope.data[name] = record
          ? formulaRecord(table, { ...Object.fromEntries(live(table).map((field) => [field.id, record[field.key]])), id: record.id })
          : formulaRecord(table, { id: "" });
        recordTables[name] = { table, id: record?.id ?? null };
      } else {
        variables.data[name] = "list";
      }
    }
    // A step's record: one of the screen's single-record queries, or (in a row's actions) the row itself.
    let rowTarget = null;
    const referenced = (reference) => (reference === "=row" ? rowTarget : recordTables[DATA_REFERENCE.exec(String(reference || ""))?.[1]]);
    const rowsQuery = tableNode ? screen.data?.[DATA_REFERENCE.exec(String(tableNode.rows))?.[1]] : null;
    if (fromScript(rowsQuery) || rowsQuery?.groupBy) {
      // A script's row (D-166), or a totals query's group (D-198, a filter chip's): no table to read it again from, so
      // what the browser sends of it is only ever handed to a script, which works through the gate as the person, or
      // shown; a step that would change it is refused, in the person's words (the Builder's are scriptRowMessage).
      const refused = scriptRowRefusal(steps);
      if (refused) throw new GateError(400, WORKED_OUT_ROW, { code: "apps_script_row_step", params: { step: refused } });
      variables.row = "map";
      scope.row = scriptRowValues(rowId);
    } else if (tableNode) {
      const table =
        referenced(tableNode.rows)?.table ?? loaded.tableNamed(screen.data?.[DATA_REFERENCE.exec(String(tableNode.rows))?.[1]]?.from);
      // A table's row is only ever named by its id, and read again here: a row the browser sends whole is never taken.
      if (!table || !rowId || !["string", "number"].includes(typeof rowId)) throw new GateError(400, "Which row?", { code: "apps_form_row_missing" });
      const record = await gate.get(actx, table.id, String(rowId));
      rowTarget = { table, id: String(record.id) };
      variables.row = celSchema(table);
      scope.row = formulaRecord(table, record);
    }
    let formValues = {};
    let picked = {}; // the files a tryout's or test's form chose, by field (pickedFiles)
    if (formNode) {
      const target = formNode.table ? { table: loaded.tableNamed(formNode.table), id: null } : referenced(formNode.record);
      if (formNode.table && !target.table) {
        throw new GateError(409, "This form's table has been removed: ask the Builder to fix the form.", { code: "apps_form_table_removed" });
      }
      if (!target) throw new GateError(404, "This form's record is missing.", { code: "apps_form_record_missing" });
      const current = formNode.table ? null : scope.data[DATA_REFERENCE.exec(formNode.record)[1]];
      let merged;
      ({ formValues, picked, merged } = formHolds(formNode, target.table, values, current, asShown));
      variables.form = { ...celSchema(target.table), valid: "bool", changed: "bool", values: "map" };
      // The form's calculated fields are worked out from what it holds now, as the browser shows them.
      const record = calculate(target.table, formulaRecord(target.table, { ...merged, id: current?.id ?? "" }), { asFormulas: true });
      scope.form = { ...record, valid: true, changed: true, values: formValues };
    }
    const evaluate = (setting) => (isFormula(setting) ? plainValue(evaluateFormula(variables, setting, scope, loaded.functions)) : setting);
    // A draft's tryout and an app's tests (`asShown`, trial.js) press a button as the screen shows it (D-175).
    const formTable = referenced(formNode?.record)?.table ?? loaded.tableNamed(formNode?.table);
    if (asShown && tableNode) refuseHiddenOnRow(screen, path, tableNode, owner, evaluate);
    if (asShown && buttonOff(owner, formNode, scope, formTable, formValues, evaluate, picked)) {
      throw new GateError(409, "This button is turned off on the screen right now, so it can't be pressed.", { code: "apps_button_disabled" });
    }
    const valuesOf = (setting) => {
      if (typeof setting === "string") {
        const result = evaluate(setting);
        return result instanceof Map ? Object.fromEntries(result) : { ...result };
      }
      return Object.fromEntries(Object.entries(setting || {}).map(([key, value]) => [key, evaluate(value)]));
    };

    const effects = [];
    const writes = [];
    // The records the steps made, and for its form's own, the file and picture fields it shows, which the browser
    // fills in once the record exists (D-140).
    const created = [];
    const removed = []; // the live records the steps put away, for the snackbar's Undo (D-232)
    const handoffs = [];
    const scriptsRun = [];
    // A visitor's writes are held to the app's visitor access by the gate, which also sets and keeps
    // the owner of their records, and changes only their own.
    const runData = async (step, txOptions) => {
      const [kind] = Object.keys(step);
      if (kind === "create") {
        const table = loaded.tableNamed(step.create.table);
        if (!table) throw new GateError(409, "This button's table has been removed: ask the Builder to fix the button.", { code: "apps_button_table_removed" });
        const typed = !publicOnly && formNode?.table === table.key && step.create.values === "=form.values" ? formValues : {}; // D-231
        const input = { ...valuesOf(step.create.values), ...presetsOver(typed, valuesOf(step.create.preset || {})) };
        writes.push({ create: table.key, values: input });
        if (dryRun) return;
        const fixed = Object.entries(step.create.preset || {}).filter(([, value]) => isFixedPreset(value) && !pageParamOf(value, screen));
        const presetIds = fixed.map(([name]) => live(table).find((field) => field.key === name)?.id);
        const writer = publicOnly ? withPresets(actx, table, presetIds) : actx;
        const made = await gate.create(writer, table.id, input, { txOptions });
        const shown = formNode?.table === table.key ? (formNode.fields || []).map(formFieldKey) : [];
        const files = live(table).filter((field) => isFileField(field) && shown.includes(field.key)).map((field) => field.key);
        const values = savedValues(actx, table, input);
        created.push({ table: table.key, id: String(made.id), values, ...(files.length ? { files } : {}) });
        // A file a tryout or test chose goes on once the record exists, as the browser puts it on: only said, never uploaded.
        if (practice && typed === formValues) practice.simulated.push(...attachesOf(picked, files));
      } else {
        const target = referenced(step[kind].record);
        if (!target?.id) throw new GateError(404, "This button's record is missing.", { code: "apps_button_record_missing" });
        if (kind === "update") {
          const input = valuesOf(step.update.set);
          writes.push({ update: target.table.key, id: target.id, values: input });
          if (!dryRun) await gate.update(actx, target.table.id, target.id, input, { txOptions });
        } else {
          writes.push({ markObsolete: target.table.key, id: target.id });
          if (!dryRun) await gate.markObsolete(actx, target.table.id, target.id, { txOptions });
          if (!dryRun && !practice) removed.push({ table: target.table.key, id: String(target.id) });
        }
      }
    };

    // An `if` step (D-140) stands for its `then` or its `else` steps, as its `when` holds as the button is pressed: what
    // the steps read (the form, the row, the screen's data and values) doesn't change while they run.
    const chosen = (list) =>
      (list || []).flatMap((step) => (step && Object.hasOwn(step, "if") ? chosen(evaluate(step.if.when) === true ? step.if.then : step.if.else) : [step]));
    const running = chosen(steps);
    // Neighbouring data steps run in one transaction; UI steps come back as effects, in order.
    for (let index = 0; index < running.length; ) {
      const [kind] = Object.keys(running[index] || {});
      if (DATA_STEPS.has(kind)) {
        const group = [];
        while (index < running.length && DATA_STEPS.has(Object.keys(running[index] || {})[0])) group.push(running[index++]);
        if (dryRun) {
          for (const step of group) await runData(step, null);
        } else {
          // A group that fails changed nothing, in a practice copy too.
          const changed = practice?.changes.length;
          await gate.withTransaction(actx, async (txOptions) => {
            if (!publicOnly) await readLocked(gate, actx, group, { referenced, scope, txOptions });
            for (const step of group) await runData(step, txOptions);
          }).catch((error) => {
            if (practice) practice.changes.length = changed;
            throw error;
          });
        }
        continue;
      }
      const step = running[index++];
      if (kind === "go") {
        const goParams = Object.entries(step.go.params || {}).map(([key, value]) => [key, String(wordsOf(evaluate(value)) ?? "")]);
        effects.push({ go: { screen: step.go.screen, params: Object.fromEntries(goParams) } });
      } else if (kind === "notify") {
        effects.push({ notify: String(evaluate(step.notify) ?? "") });
      } else if (kind === "celebrate") {
        // Confetti and its words (D-143), drawn by the browser.
        effects.push({ celebrate: String(evaluate(step.celebrate) ?? "").slice(0, 500) });
      } else if (kind === "openDialog" || kind === "closeDialog") {
        effects.push({ [kind]: step[kind] });
      } else if (kind === "set") {
        // A screen value, set in the browser as an input sets it: only a declared one, as its type.
        const declared = screen.state?.[step.set?.state];
        if (declared) {
          const raw = plainValue(evaluate(step.set.value));
          const value = declared.type === "double" ? Number(raw) || 0 : declared.type === "bool" ? Boolean(raw)
            : declared.type === "list" ? (Array.isArray(raw) ? raw.map(String) : []) : String(raw ?? "");
          effects.push({ set: { state: step.set.state, value } });
        }
      } else if (kind === "runScript") {
        // A button's script runs in turn (in a draft preview, on its practice copy); what it returns becomes effects.
        const input = scriptInput(step.runScript.input, evaluate);
        scriptsRun.push({ script: step.runScript.script, input });
        if (dryRun) continue;
        const out = { confirms: [] };
        const result = await scripts.runNamed("action", loaded.app.id, step.runScript.script, input, {
          kind: "button",
          screen: screenKey,
          by: ctx.actor?.name || null
        }, reachOf(actx), ctx.options, out);
        effects.push(...scriptEffects(result, loaded.definition.screens));
        // Changes in connected apps the person's approval rules ask about (D-136): the screen asks them to confirm each.
        effects.push(...out.confirms.map((confirm) => ({ confirmConnected: confirm })));
      } else if (kind === "askBot") {
        const bot = await apps.botOf(step.askBot.bot, ctx.options);
        if (!bot) throw new GateError(409, "The bot this button asks no longer exists: ask the Builder to fix the button.", { code: "apps_bot_gone" });
        // An archived bot takes no tasks (D-108) until someone resumes it.
        if (bot.archivedAt) {
          throw new GateError(409, `${bot.name} is archived, so it can't take this task. Whoever made it, or an owner or admin, can resume it under Archived bots in Bots.`, {
            code: "apps_bot_archived",
            params: { name: bot.name }
          });
        }
        handoffs.push({ bot, task: String(evaluate(step.askBot.task) ?? "").slice(0, 2000) });
        if (!dryRun && !practice) effects.push({ notify: `Sent to ${bot.name}` });
      }
    }
    // What a create form sends once its button added the record (D-137): after every step succeeded, never in a preview.
    const made = formNode?.onSubmit && !dryRun && !practice ? created.find((entry) => entry.table === formNode.table) : null;
    const seen = { variables, scope, functions: loaded.functions };
    if (made) effects.push(...(await sendOnSubmit(scripts, actx, loaded, formNode, made, seen)));
    // Tasks go out only once every step has succeeded, and never from a draft preview.
    const record = scope.form || scope.row;
    for (const { bot, task } of dryRun || practice ? [] : handoffs) {
      const values = record
        ? Object.fromEntries(Object.entries(record).filter(([key]) => !["valid", "changed", "values"].includes(key)))
        : null;
      await apps.queueTask({
        kind: "handoff",
        botId: String(bot.id),
        userId: ctx.userId ?? null,
        title: `Task from ${loaded.app.name}`,
        prompt: [
          `Task from the app "${loaded.app.name}" (screen ${screenKey}), sent by ${ctx.actor?.name || "a person"} with a button: ${task}`,
          ...(values ? [`The record on screen:\n${dataOnly(values)}`] : [])
        ].join("\n\n")
      }, ctx.options);
    }
    const wouldSend = handoffs.map(({ bot, task }) => ({ bot: bot.name, task }));
    return {
      effects,
      ...(created.length ? { created: created.map(({ values: _values, ...entry }) => entry) } : {}),
      ...(removed.length ? { removed } : {}),
      ...(dryRun ? { dryRun: true, wouldWrite: writes, wouldSend, wouldRun: scriptsRun } : {}),
      ...(practice ? { practice: { changes: practice.changes, wouldSend, simulated: practice.simulated } } : {})
    };
  }

  /**
   * The records a form's link field can be set to (`path`: the form, as stepsAt's paths name it; `field`: the link's
   * key), the first 100 or those whose title has `search`, read through the gate, so a visitor gets only rows their
   * access lets them read (D-66) and a draft's preview its practice copy. Answers `{ items: [{ value, title }] }`.
   */
  async function linkChoices(ctx, { slug, version, screen: screenKey, path, field: fieldKey, search = "", state, params, loaded: given = null }) {
    const { loaded, actx } = await screenFor(ctx, slug, version, screenKey, given);
    const node = nodeAt(loaded.screen, path);
    const shown = (node?.type === "form" ? node.fields || [] : []).map(formFieldKey);
    // A create form names its table; an edit form its record, one of the screen's data ({ record: table, id }).
    const recordQuery = loaded.screen.data?.[String(node?.record || "").replace(/^=data\./u, "")];
    const table = node?.type === "form" ? loaded.tableNamed(node.table || recordQuery?.record) : null;
    const key = String(fieldKey);
    const field = shown.includes(key) ? table?.fields.find((entry) => !entry.obsolete && entry.key === key) : null;
    if (!field || field.type !== "link") {
      throw new GateError(404, "That form has no link field of that name.", { code: "apps_link_field_not_found" });
    }
    const { table: target } = await gate.tableFor(field.options?.target, actx.options);
    const text = String(search || "").trim().toLowerCase().slice(0, 100);
    // Choices from one of the screen's lists (D-144): what that query reads with the page's values, searched as a list is.
    const entry = (node.fields || []).find((item) => formFieldKey(item) === key);
    const list = DATA_REFERENCE.exec(String(entry?.choices || ""))?.[1];
    if (list) {
      const page = withVisitor(pageValues(loaded.screen, state, params), ctx.visitor, ctx.actor);
      const { records = [] } = await runQuery(actx, loaded, page, list, 1, { search: text });
      const title = target.fields.find((item) => item.id === target.titleFieldId)?.key;
      return { items: records.map((record) => ({ value: String(record.id), title: String(record[title] ?? `#${record.id}`) })) };
    }
    // Its title, case-insensitively, as the Data tab's search looks.
    const where = text
      ? {
          plan: { kind: "like", mode: "contains", field: { name: target.titleFieldId, lower: true }, value: "state.q" },
          variables: { state: { q: "string" }, params: {} },
          values: { state: { q: text }, params: {} }
        }
      : null;
    const { records } = await gate.read(actx, target.id, { where, sort: [], page: { size: 100, number: 1 } });
    return { items: records.map((record) => ({ value: String(record.id), title: String(record[target.titleFieldId] ?? `#${record.id}`) })) };
  }

  /**
   * A card moved on a board, calendar or timeline (`path`: the part; boards.js): its record (`row`) takes the column's
   * choice, or its dates move by `to` days, through the data gate as an edit of those fields (its checks, the table's
   * rules, a visitor's access, a draft's practice copy). A view, and a part with `move: false`, only show. Answers
   * `{ dryRun }` when a draft has nothing to preview on, as its buttons do.
   */
  async function move(ctx, { slug, version, screen: screenKey, path, row: rowId, to, loaded: given = null }) {
    const { loaded, actx } = await screenFor(ctx, slug, version, screenKey, given);
    if (loaded.app.kind === "view") throw new GateError(403, "A view only shows things.", { code: "apps_view_read_only" });
    const node = nodeAt(loaded.screen, path);
    if (!isBoard(node) || node.move === false) {
      throw new GateError(404, "That isn't a board, calendar or timeline whose cards move.", { code: "apps_move_not_found" });
    }
    const table = loaded.tableNamed(loaded.screen.data?.[DATA_REFERENCE.exec(String(node.rows))?.[1]]?.from);
    // Named as boards.js names it ("this board"), never the Builder's word "part".
    if (!table) throw new GateError(409, `This ${node.type}'s table has been removed: ask the Builder to fix it.`, { code: "apps_form_table_removed" });
    const record = await gate.get(actx, table.id, String(rowId ?? ""));
    let values;
    try {
      values = movedValues(node, table, record, to);
    } catch (error) {
      throw new GateError(400, error.message, { code: "apps_move_invalid" });
    }
    if (!ctx.visitor && version === "draft" && !actx.practice) return { dryRun: true };
    await gate.update(actx, table.id, record.id, values);
    return { moved: true };
  }

  return Object.freeze({
    linkChoices,
    prepared,
    query,
    action,
    move
  });
}
