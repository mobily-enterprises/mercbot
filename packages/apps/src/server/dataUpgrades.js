// readable-check: allow no-direct-knex - infrastructure: an upgrade's fill, its marks and an own step's owners are one UPDATE of a home's AnyAPI runtime table each (no table resource describes those tables), through AnyAPI's own storage adapter (an own step's with its records' makers, the apps repository's subquery)
// readable-check: allow no-transaction-reader - infrastructure: those UPDATEs run in the transaction of the update they belong to, which AnyAPI takes as its own Knex transaction
import { CATALOG, catalogTablesUsed } from "./tableCatalog.js";
import { OBSOLETE, STORAGE_TYPES } from "./anyapi.js";
import { rollupStarts } from "./rollups.js";
import { applyPlan } from "./sqlPlan.js";
import { GateError, cleanRecord, cleanValueOf, isRefusal } from "./validate.js";
import { refuse } from "./visitorAccess.js";
import { celSchema } from "../shared/formulas.js";
import { choiceValue } from "../shared/choiceLooks.js";
import { isDayRollup } from "../shared/dayRollups.js";
import { compileWhere, planToIds } from "../shared/where.js";
import { OWNER_KEY, isPersonal, ownerFieldOf } from "../shared/tableAccess.js";

// Moving an app's data along with a new version of it (D-169): the owner, "not full on migrations etc -- this is simple
// stuff. But it needs to be simple and bullet proof." A template's `upgrades` are a short list, in order, each
// `{ id, note, steps }`, of these kinds of step on the home's records and fields:
// - fill: `{ fill: { table, field, value | from, by?, where? } }` sets `field` on the table's live records where it's empty,
//   to a constant or to another field of the same record, in one statement; with `by`, a link is set to the live record
//   of its table whose `by` field holds the words the record's `from` field holds (case and spaces around them aside;
//   the earliest made where several do), and a record whose words match none keeps its link empty (Hiring's text roles
//   linked to their job openings). With `from` a list of 2 or 3 of the record's fields, a unique text field is set to their
//   values joined by ":" (a key: Habits' habit and day), on the records no other live record of the same person shares the
//   key with or holds it already; those that do keep it empty, and none is removed. With `unlinkedBy: { table, link }`,
//   a fill leaves out the records a live record of that table links to by its `link` (a link to the filled table): Event
//   sign-ups opens sign-ups only on the events no linked calendar keeps (calendar_events.event). A home without that
//   table has nothing linking, so none is left out. With `daysBefore`, a number field of the record, a date field is set
//   to the `from` date that many whole days before it (an empty number: none; at most DAYS_MOST either way), as a rule
//   keeps it on each save: Contracts and renewals' notice date, its end less its notice (2026-12-12).
// - copy: `{ copy: { from, where?, to, values, markSource? } }` makes one record in `to` for each live `from` record
//   `where` keeps (at most COPY_MAX a step), its values by `to` field: a `from` field's name, "id" (the source record,
//   for a link to it) or a constant (`{ "value": … }`, or any number or yes/no); a link is carried over by id, and a
//   link to a record an earlier copy of the same upgrade copied goes to its copy. `markSource` sets constants on the
//   source records copied (done: yes).
// - own: `{ own: { table } }` makes a table everyone shared each person's own (D-145; the review's Q20, for Journal and
//   Workouts): each record becomes the person's of the home who made it (its audit trail's create), or the person a
//   bot or script made it for (that create's via), one that names no person the person's running the upgrade, and the
//   table's Whose field, made empty by the update's tables first, becomes its owner field. Refused while a stored total
//   adds the table up onto one everyone shares.
// - optional: `{ optional: { table, field } }` makes a field of the template's own that its new version no longer requires
//   optional (D-169 amended, 2026-12-12: an update may relax a check, never add one): no record changes, the field's other
//   checks stay, and one already optional stays as it is. Customer orders' Unit price, which its rule fills when empty.
// - clear: `{ clear: { table, fields } }` empties the named fields (1 to CLEAR_MOST, each stored, optional, of words,
//   numbers, dates or choices) on every record of a table of the template's own, put-away ones too, in one statement: a
//   value an earlier version kept that the new one no longer wants anywhere, such as the old Calendar's channel secrets.
//   Each record emptied is in its history as those fields emptied, never with the value they held (2026-12-23).
// Every step goes through the data gate's fences (the home, private tables the person may not change, each person's own
// tables) and is checked against the tables before anything runs; a run is one transaction, all or nothing.

export const UPGRADES_MAX = 20;
export const STEPS_MAX = 5;
/** The most fields one clear step empties. */
export const CLEAR_MOST = 10;
const COPY_MAX = 10000;
// The most days a `daysBefore` fill moves a date, either way: a number past it counts as it, so no date leaves the calendar.
export const DAYS_MOST = 36500;
const ID = /^[a-z0-9][a-z0-9_.-]{0,63}$/u;
const NOTE_MAX = 300;
// What a step's formula may read: the record's own fields, never a screen's or a person's.
const PAGE_WORDS = /\b(state|params|me|visitor)\s*\./u;
const NO_VALUE = ["file", "image", "link", "person"];
// Fields a clear empties: those holding a value of their own, never files, links, people or several at once.
const CLEARABLE = ["text", "longtext", "email", "phone", "url", "choice", "address", "colour", "number", "money", "date", "datetime", "yesno"];
// Fields that hold words, which a fill `by` matches.
const WORDS = ["text", "longtext", "email", "phone", "url", "choice", "address", "colour"];

/** The words of a value the person reads: "Name", "Shopping items". */
const tableWords = (table) => table.label || table.key;

/** A template table's fields by key, as the checks read them (fieldShape). */
const fieldsByKey = (fields) => new Map(fields.map((field) => [field.key, fieldShape(field, field.target)]));

/**
 * A field as the checks read it: `{ key, label, type, target (a table key), choices, required, unique, multiple, owner,
 * computed }`.
 * A table as they read it is its key, words, whether it's each person's own, and these, its live fields, by key.
 */
const fieldShape = (field, targetKey) => ({
  key: field.key,
  label: field.label || field.key,
  type: field.type,
  target: field.type === "link" ? targetKey : null,
  // A template's choices may carry looks (D-334): the checks compare their words.
  choices: (field.choices || field.options?.choices)?.map(choiceValue) ?? null,
  required: Boolean(field.required ?? field.options?.required),
  unique: Boolean(field.unique ?? field.options?.unique),
  // A person or link field holding several (D-334) holds a list, which a single one can't take, nor give.
  multiple: Boolean(field.multiple ?? field.options?.multiple),
  owner: Boolean(field.options?.owner),
  computed: Boolean(field.formula || field.rollup || field.options?.formula || field.options?.rollup)
});

/** The home's live tables (the registry's) as the checks read them, by key. */
export function homeShapes(tables) {
  const keyOf = new Map(tables.map((table) => [table.id, table.key]));
  return new Map(tables.filter((table) => !table.obsolete).map((table) => {
    const fields = table.fields.filter((field) => !field.obsolete);
    return [table.key, {
      key: table.key,
      label: table.label,
      personal: fields.some((field) => field.options?.owner === true),
      fields: new Map(fields.map((field) => [field.key, fieldShape(field, keyOf.get(field.options?.target) ?? null)]))
    }];
  }));
}

/**
 * The tables a template's app has once its update made them (its own, the shared ones it uses with those they need), and
 * every other shared table, which a copy may read from: `made` says which an upgrade may write.
 */
function templateShapes(template) {
  const shapes = new Map();
  const add = (entry, made) => {
    const extra = template.tables.find((table) => table.key === entry.key);
    const fields = [...entry.fields, ...(extra?.fields || []).filter((field) => !entry.fields.some((known) => known.key === field.key))];
    const old = shapes.get(entry.key);
    if (old && (old.made || !made)) return;
    shapes.set(entry.key, { key: entry.key, label: entry.label, made, personal: false, fields: fieldsByKey(fields) });
  };
  for (const key of catalogTablesUsed(template)) add(CATALOG.get(key), true);
  for (const table of template.tables) {
    if (CATALOG.has(table.key)) {
      add(CATALOG.get(table.key), true);
      continue;
    }
    const whose = table.personal ? [{ key: "whose", type: "person", options: { owner: true } }] : [];
    const fields = [...table.fields, ...whose];
    shapes.set(table.key, { key: table.key, label: table.key, made: true, personal: Boolean(table.personal), fields: fieldsByKey(fields) });
  }
  for (const entry of CATALOG.values()) add(entry, false);
  return shapes;
}

/** Whether a `from` field's values fit a `to` field as they are: the same kind of value, and every one the field takes. */
function fits(to, from) {
  if (STORAGE_TYPES[to.type] !== STORAGE_TYPES[from.type] || to.multiple !== from.multiple) return false;
  if (to.type === from.type) {
    if (to.type === "link") return to.target === from.target;
    if (to.type === "choice" || (to.type === "tags" && to.choices?.length)) return (from.choices || []).length > 0 && from.choices.every((choice) => to.choices.includes(choice));
    return true;
  }
  // Words go into words: a short text takes any short value, notes take any but a link or a person, and an address any
  // text (D-334).
  if (to.type === "text") return ["email", "phone", "url", "choice", "address", "colour"].includes(from.type);
  if (to.type === "longtext") return ["text", "email", "phone", "url", "choice", "address", "colour"].includes(from.type);
  if (to.type === "address") return from.type === "text";
  return false;
}

/** A constant's problem for a field, or null: as the field cleans it, and never empty. */
function valueProblem(field, value) {
  if (NO_VALUE.includes(field.type)) return `${field.label} is a ${field.type} field, which takes no constant: give a field instead.`;
  if (value === null || value === undefined || value === "") return `${field.label}: an upgrade sets a value, never an empty one.`;
  try {
    cleanValueOf({ key: field.key, label: field.label, type: field.type, options: { choices: field.choices || undefined } }, value);
    return null;
  } catch (error) {
    return error.message;
  }
}

/** A step's `where`'s problem over `table`, or null: a formula ("=…") over the record's own fields that the database runs. */
function whereProblem(table, where) {
  if (where === undefined || where === null) return null;
  if (typeof where !== "string" || !where.startsWith("=")) return `its where is a formula starting with "=", over ${tableWords(table)}'s fields.`;
  if (PAGE_WORDS.test(where)) return "its where reads only the record's own fields, never a screen's state, params, me or visitor.";
  try {
    whereOf(table, where);
    return null;
  } catch (error) {
    return `its where can't be run: ${error?.message || error}`;
  }
}

/**
 * A fill's `unlinkedBy`'s problem, or null: another table (`table`) and its link field (`link`) to the filled one. A home
 * that lacks the table (`fromMissing: "skip"`, the home's own check) has nothing linking, so that's no problem.
 */
function unlinkedProblem(target, unlinkedBy, table, fromMissing) {
  const { table: key, link: linkKey, ...extra } = unlinkedBy && typeof unlinkedBy === "object" ? unlinkedBy : {};
  if (typeof key !== "string" || typeof linkKey !== "string" || Object.keys(extra).length) {
    return `unlinkedBy names a table and its link to ${tableWords(target)}: { "table", "link" }.`;
  }
  const linking = table(key);
  if (!linking) return fromMissing === "skip" ? null : `there's no table "${key}" whose links leave records out.`;
  const link = linking.fields.get(linkKey);
  if (!link || link.type !== "link" || link.target !== target.key) return `${tableWords(linking)} has no link "${linkKey}" to ${tableWords(target)} to leave records out by.`;
  return null;
}

/** A `where` formula over a table's fields by key as the record store's where, its fields by `ids` (key → field id). */
function whereOf(table, source, ids = null) {
  const schema = celSchema({ fields: [...table.fields.values()].map((field) => ({ key: field.key, type: field.type })) });
  const plan = compileWhere(schema, source);
  const keyed = ids ?? new Map([...table.fields.keys()].map((key) => [key, key]));
  return { plan: planToIds(plan, keyed), variables: {}, values: {} };
}

/**
 * The problems of an upgrade's steps, each a sentence naming the step: their shape, the tables and fields they name, that
 * the values fit, and (with `written`) that what they change is a table they may change. Empty when they're sound.
 * @param {unknown} steps
 * @param {Map<string, object>} tables homeShapes' or templateShapes'
 * @param {{ at?: string, writable?: (table: object) => string | null, fromMissing?: "problem" | "skip" }} [how] `writable` answers
 *   why a table can't be changed by these steps, or null; `fromMissing: "skip"` lets a copy read a table the home lacks
 *   (it copies nothing).
 */
export function stepProblems(steps, tables, { at = "", writable = () => null, fromMissing = "problem" } = {}) {
  const problems = [];
  if (!Array.isArray(steps) || !steps.length || steps.length > STEPS_MAX) {
    return [`${at}its steps are a list of 1 to ${STEPS_MAX}.`];
  }
  // Each earlier copy's tables, for links carried over to the copies it made.
  const copied = [];
  steps.forEach((step, index) => {
    const where = `${at}step ${index + 1}`;
    const fail = (problem) => problems.push(`${where}: ${problem}`);
    const kinds = step && typeof step === "object" ? Object.keys(step) : [];
    if (kinds.length !== 1 || !["fill", "copy", "own", "optional", "clear"].includes(kinds[0]) || !step[kinds[0]] || typeof step[kinds[0]] !== "object") {
      fail('a step is { "fill": { … } }, { "copy": { … } }, { "own": { … } }, { "optional": { … } } or { "clear": { … } }.');
      return;
    }
    const table = (key) => tables.get(String(key ?? ""));
    const written = (target) => {
      const why = writable(target);
      if (why) fail(why);
    };
    if (kinds[0] === "own") {
      const { table: key, ...extra } = step.own;
      if (Object.keys(extra).length) return fail(`an own step has no "${Object.keys(extra)[0]}".`);
      const target = table(key);
      if (!target) return fail(`there's no table "${key}".`);
      const why = writable(target);
      if (why) return fail(why);
      if (target.fields.get(OWNER_KEY)?.type !== "person") {
        fail(`${tableWords(target)} has no Whose field (a person, "${OWNER_KEY}") to keep whose each record is: make the table personal first.`);
      }
      return;
    }
    if (kinds[0] === "optional") {
      const { table: key, field: fieldKey, ...extra } = step.optional;
      if (Object.keys(extra).length) return fail(`an optional step has no "${Object.keys(extra)[0]}".`);
      const target = table(key);
      if (!target) return fail(`there's no table "${key}".`);
      const why = writable(target);
      if (why) return fail(why);
      if (CATALOG.has(target.key)) return fail(`${tableWords(target)} is a table the home's apps share: its checks are the home's, never one app's update to relax.`);
      const field = target.fields.get(String(fieldKey ?? ""));
      if (!field) return fail(`${tableWords(target)} has no field "${fieldKey}".`);
      if (field.computed || field.owner) fail(`${field.label} is worked out by the app, so it has no checks to relax.`);
      return;
    }
    if (kinds[0] === "clear") {
      const { table: key, fields, ...extra } = step.clear;
      if (Object.keys(extra).length) return fail(`a clear has no "${Object.keys(extra)[0]}".`);
      const target = table(key);
      if (!target) return fail(`there's no table "${key}".`);
      const why = writable(target);
      if (why) return fail(why);
      if (CATALOG.has(target.key)) return fail(`${tableWords(target)} is a table the home's apps share: its records are the home's, never one app's update to empty.`);
      if (!Array.isArray(fields) || !fields.length || fields.length > CLEAR_MOST || new Set(fields).size !== fields.length) {
        return fail(`a clear empties a list of 1 to ${CLEAR_MOST} fields, each once.`);
      }
      for (const fieldKey of fields) {
        const field = target.fields.get(String(fieldKey));
        if (!field) return fail(`${tableWords(target)} has no field "${fieldKey}".`);
        if (field.computed || field.owner) return fail(`${field.label} is worked out by the app, so an upgrade can't empty it.`);
        if (field.required) return fail(`${field.label} is required, so an upgrade can't empty it.`);
        if (!CLEARABLE.includes(field.type) || field.multiple) return fail(`${field.label} is a ${field.type} field, which a clear doesn't empty.`);
      }
      return;
    }
    if (kinds[0] === "fill") {
      const { table: key, field: fieldKey, value, from, by, where: filter, unlinkedBy, daysBefore, ...extra } = step.fill;
      if (Object.keys(extra).length) return fail(`a fill has no "${Object.keys(extra)[0]}".`);
      const target = table(key);
      if (!target) return fail(`there's no table "${key}".`);
      written(target);
      const field = target.fields.get(String(fieldKey ?? ""));
      if (!field) return fail(`${tableWords(target)} has no field "${fieldKey}".`);
      if (field.computed || field.owner) return fail(`${field.label} is worked out by the app, so an upgrade can't set it.`);
      if (unlinkedBy !== undefined) {
        const linkProblem = unlinkedProblem(target, unlinkedBy, table, fromMissing);
        if (linkProblem) return fail(linkProblem);
      }
      if (daysBefore !== undefined) {
        if (field.type !== "date") return fail(`${field.label} is a ${field.type} field: a fill so many days before another date fills a date.`);
        if (by !== undefined) return fail("a fill so many days before another date finds no link by words.");
        if (typeof from !== "string" || value !== undefined) return fail("a fill so many days before another date takes that date from another field of the record (from).");
        const source = target.fields.get(from);
        if (!source || source.computed) return fail(`${tableWords(target)} has no stored field "${from}" to fill from.`);
        if (source.key === field.key) return fail("a fill takes from another field.");
        if (source.type !== "date") return fail(`${source.label} (${source.type}) isn't a date to count days back from.`);
        const days = target.fields.get(String(daysBefore));
        if (!days || days.computed || days.type !== "number") return fail(`${tableWords(target)} has no stored number field "${daysBefore}" to count the days by.`);
        const problem = whereProblem(target, filter);
        if (problem) fail(problem);
        return;
      }
      if (Array.isArray(from)) {
        if (unlinkedBy !== undefined) return fail("a fill that joins fields into a key leaves no records out by links.");
        if (value !== undefined || by !== undefined) return fail("a fill sets either a value or from (another field), one of them.");
        if (from.length < 2 || from.length > 3 || new Set(from).size !== from.length) return fail("a fill joins 2 or 3 fields of the record (from), each once.");
        for (const key of from) {
          const source = target.fields.get(String(key));
          if (!source || source.computed) return fail(`${tableWords(target)} has no stored field "${key}" to fill from.`);
          if (source.key === field.key) return fail("a fill takes from other fields.");
        }
        if (field.type !== "text" || !field.unique) return fail(`${field.label} (${field.type}) isn't unique: a fill joins fields into a unique text field only.`);
        const problem = whereProblem(target, filter);
        if (problem) fail(problem);
        return;
      }
      if (field.unique) return fail(`${field.label} is unique, so no upgrade fills it: each record's own value is given by hand.`);
      if (["file", "image"].includes(field.type)) return fail(`${field.label} holds files, which an upgrade can't fill.`);
      if (by !== undefined) {
        if (field.type !== "link") return fail(`${field.label} is a ${field.type} field: a fill by words fills a link.`);
        if (from === undefined || value !== undefined) return fail("a fill by words takes them from another field of the record (from).");
        const source = target.fields.get(String(from));
        if (!source || source.computed) return fail(`${tableWords(target)} has no stored field "${from}" to fill from.`);
        if (!WORDS.includes(source.type)) return fail(`${source.label} (${source.type}) isn't words to find ${field.label} by.`);
        const linked = table(field.target);
        if (!linked) return fail(`there's no table "${field.target}" for ${field.label} to link to.`);
        if (linked.personal) return fail("each person's own records stay theirs: a fill finds a link by words only in a table everyone shares.");
        const words = linked.fields.get(String(by));
        if (!words || words.computed || !WORDS.includes(words.type)) return fail(`${tableWords(linked)} has no words field "${by}" to find ${field.label} by.`);
        const problem = whereProblem(target, filter);
        if (problem) fail(problem);
        return;
      }
      if ((value === undefined) === (from === undefined)) return fail("a fill sets either a value or from (another field), one of them.");
      if (value !== undefined) {
        const problem = valueProblem(field, value);
        if (problem) fail(problem);
      } else {
        const source = target.fields.get(String(from));
        if (!source || source.computed) return fail(`${tableWords(target)} has no stored field "${from}" to fill from.`);
        if (source.key === field.key) return fail("a fill takes from another field.");
        if (!fits(field, source)) return fail(`${source.label} (${source.type}) doesn't fit ${field.label} (${field.type}).`);
      }
      const problem = whereProblem(target, filter);
      if (problem) fail(problem);
      return;
    }
    const { from: fromKey, to: toKey, where: filter, values, markSource, ...extra } = step.copy;
    if (Object.keys(extra).length) return fail(`a copy has no "${Object.keys(extra)[0]}".`);
    const source = table(fromKey);
    const target = table(toKey);
    if (!source && fromMissing === "problem") return fail(`there's no table "${fromKey}" to copy from.`);
    if (!target) return fail(`there's no table "${toKey}" to copy to.`);
    if (String(fromKey) === String(toKey)) return fail("a copy goes to another table.");
    written(target);
    if (target.personal || source?.personal) return fail("each person's own records stay theirs: an upgrade copies no personal table.");
    if (!values || typeof values !== "object" || Array.isArray(values) || !Object.keys(values).length) return fail("a copy's values name the fields it sets.");
    copied.push({ from: String(fromKey), to: String(toKey) });
    if (!source) return;
    const earlier = copied.slice(0, -1);
    const carried = (fromTable, toTable) => fromTable === toTable || earlier.some((copy) => copy.from === fromTable && copy.to === toTable);
    for (const [toField, given] of Object.entries(values)) {
      const field = target.fields.get(toField);
      if (!field) {
        fail(`${tableWords(target)} has no field "${toField}".`);
        continue;
      }
      if (field.computed || field.owner) {
        fail(`${field.label} is worked out by the app, so a copy can't set it.`);
        continue;
      }
      if (["file", "image"].includes(field.type)) {
        fail(`${field.label} holds files, which a copy can't carry.`);
        continue;
      }
      if (given === "id") {
        if (field.type !== "link" || !carried(source.key, field.target)) fail(`${field.label}: "id" is the source record, for a link to ${tableWords(source)}.`);
        continue;
      }
      if (typeof given === "string") {
        const from = source.fields.get(given);
        if (!from || from.computed) {
          fail(`${tableWords(source)} has no stored field "${given}": a word written as it is goes in { "value": "${given}" }.`);
          continue;
        }
        const linked = field.type === "link" && from.type === "link" && carried(from.target, field.target);
        if (!linked && !fits(field, from)) fail(`${from.label} (${from.type}) doesn't fit ${field.label} (${field.type}).`);
        continue;
      }
      const constant = given && typeof given === "object" && !Array.isArray(given) ? given.value : given;
      const problem = valueProblem(field, constant);
      if (problem) fail(problem);
    }
    for (const field of target.fields.values()) {
      if (field.required && !field.computed && !Object.hasOwn(values, field.key)) fail(`${tableWords(target)}'s ${field.label} is required, so the copy sets it.`);
    }
    const problem = whereProblem(source, filter);
    if (problem) fail(problem);
    if (markSource !== undefined) {
      if (!markSource || typeof markSource !== "object" || Array.isArray(markSource) || !Object.keys(markSource).length) {
        return fail("markSource sets fields of the records copied: { \"<field>\": value }.");
      }
      written(source);
      for (const [key, value] of Object.entries(markSource)) {
        const field = source.fields.get(key);
        if (!field || field.computed || field.owner || field.unique) {
          fail(`markSource: ${tableWords(source)} has no field "${key}" an upgrade may set.`);
          continue;
        }
        const wrong = valueProblem(field, value);
        if (wrong) fail(`markSource: ${wrong}`);
      }
    }
  });
  return problems;
}

/**
 * The problems of a template's `upgrades`, each a sentence naming the template, the upgrade and the step: at most
 * UPGRADES_MAX, each with an id never used twice, a note for people and its steps, which change only tables the template
 * makes. Empty when they're sound, or when it has none.
 * @param {object} template
 */
export function upgradesProblems(template) {
  const at = `Template "${template.key}"`;
  if (template.upgrades === undefined) return [];
  const { upgrades } = template;
  if (!Array.isArray(upgrades) || upgrades.length > UPGRADES_MAX) return [`${at}: its upgrades are a list of at most ${UPGRADES_MAX}.`];
  const tables = templateShapes(template);
  const writable = (table) => (table.made ? null : `${tableWords(table)} isn't one of this template's tables, so its upgrades can't change it.`);
  const seen = new Set();
  return upgrades.flatMap((upgrade, index) => {
    const id = upgrade?.id;
    const named = `${at}, upgrade ${ID.test(String(id ?? "")) ? `"${id}"` : index + 1}`;
    const problems = [];
    if (!ID.test(String(id ?? ""))) problems.push(`${named}: its id is a–z, 0–9, ".", "-" and "_", at most 64.`);
    else if (seen.has(id)) problems.push(`${named}: its id is used twice; an id is never used again.`);
    seen.add(id);
    const note = typeof upgrade?.note === "string" ? upgrade.note.trim() : "";
    if (!note || note.length > NOTE_MAX) problems.push(`${named}: its note says what it does, for people, in at most ${NOTE_MAX} characters.`);
    const extra = Object.keys(upgrade || {}).filter((key) => !["id", "note", "steps"].includes(key));
    if (extra.length) problems.push(`${named}: an upgrade has no "${extra[0]}".`);
    const steps = stepProblems(upgrade?.steps, tables, { at: `${named}, `, writable });
    // An optional step only relaxes: the field it makes optional is one the template's new version no longer requires.
    const still = steps.length || !Array.isArray(upgrade?.steps) ? [] : upgrade.steps.flatMap((step, place) => {
      const field = step.optional ? tables.get(step.optional.table).fields.get(step.optional.field) : null;
      return field?.required ? [`${named}, step ${place + 1}: ${field.label} is still required in this template: an optional step makes optional only a field it no longer requires.`] : [];
    });
    return [...problems, ...steps, ...still];
  });
}

/** A template's upgrade ids, in order. */
export const upgradeIds = (template) => (template.upgrades || []).map((upgrade) => upgrade.id);

/** The upgrades an app hasn't run, in order: those whose id isn't among `done`. */
export const pendingUpgrades = (template, done = []) => (template.upgrades || []).filter((upgrade) => !done.includes(upgrade.id));

/** A template's upgrades as copy `rename` of it has its tables (templateCopies.js ownCopy). */
export function renamedUpgrades(upgrades, rename) {
  return (upgrades || []).map((upgrade) => ({
    ...upgrade,
    steps: upgrade.steps.map((step) => {
      if (step.fill) return { fill: { ...step.fill, table: rename(step.fill.table) } };
      if (step.own) return { own: { ...step.own, table: rename(step.own.table) } };
      if (step.optional) return { optional: { ...step.optional, table: rename(step.optional.table) } };
      if (step.clear) return { clear: { ...step.clear, table: rename(step.clear.table) } };
      return { copy: { ...step.copy, from: rename(step.copy.from), to: rename(step.copy.to) } };
    })
  }));
}

/** A label as its owner's: "Lab groups'", "Budget's". */
const whoseWords = (label) => (/s$/u.test(label) ? `${label}'` : `${label}'s`);

/**
 * A step in words, for the person and the Builder: "fill Shopping items' Unit", "copy List items to Shopping items",
 * "make Journal entries each person's own", "make Order lines' unit_price optional".
 */
export function stepWords(step, tables = new Map()) {
  const words = (key) => (tables.get(key) ? tableWords(tables.get(key)) : key);
  if (step.own) return `make ${words(step.own.table)} each person's own`;
  if (step.optional) return `make ${whoseWords(words(step.optional.table))} ${step.optional.field} optional`;
  if (step.clear) return `empty ${whoseWords(words(step.clear.table))} ${step.clear.fields.join(", ")}`;
  return step.fill ? `fill ${words(step.fill.table)}'s ${step.fill.field}` : `copy ${words(step.copy.from)} to ${words(step.copy.to)}`;
}

/** A new record's audit changes: each value set, from nothing. */
const fromNothing = (values) =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null).map(([fieldId, value]) => [fieldId, [null, value]]));

/** A record's audit changes: each value set, from what it was (`before`, by field id). */
const fromTo = (before, values) =>
  Object.fromEntries(Object.entries(values).map(([fieldId, value]) => [fieldId, [before?.[fieldId] ?? null, value]]));

/** A dry run's end: what its steps did, thrown so its transaction rolls them back. */
class DryRun extends Error {
  constructor(done) {
    super("dry run");
    this.done = done;
  }
}

/**
 * The data gate's upgrades (D-169): steps run on the home's records as the ctx's person, through the gate's fences.
 * @param {object} gate the gate's own parts
 * @param {Function} gate.loadTables the home's tables (the registry's)
 * @param {object} gate.guard tableGuard.js
 * @param {Function} gate.apiFor the record store for a ctx and table
 * @param {Function} gate.withTransaction the gate's
 * @param {Function} gate.audited a change's audit entries and notice, many at once: (ctx, table, rows, txOptions)
 * @param {Function} gate.blankHistory a clear's fields blanked in its table's history: (ctx, table, fieldIds, txOptions)
 * @param {Function} gate.followed roll-ups over records just written
 * @param {Function} gate.uniqueTakenIn new records' unique values against each other and the table
 * @param {object} gate.owning an own step's parts (dataUpgrades.js own)
 * @param {Function} gate.owning.makeOwner a table's Whose field made its owner field, in the run's transaction:
 *   (ctx, table, field, txOptions)
 * @param {Function} gate.owning.tablesChanged the home's cached tables dropped once a run that made one personal
 *   committed: (options)
 * @param {Function} gate.owning.makerOf who made a record, `{ query }`: a subquery of its maker's id (the person who made
 *   it, or whom a bot or script made it for), for the record the column `id` names: (ctx, table, id)
 * @param {Function} [gate.makeOptional] a field made optional in the run's transaction, answering whether it was required:
 *   (ctx, table, field, txOptions) (dataUpgrades.js optional)
 */
export function createDataUpgrades({ loadTables, guard, apiFor, withTransaction, audited, blankHistory, followed, uniqueTakenIn, owning, makeOptional }) {
  const { makeOwner, tablesChanged, makerOf } = owning;
  /** The live table of the call's home by key, held to the person's fences (403 for a private one they can't change). */
  async function tableOf(ctx, tables, key, forWrite) {
    const table = tables.find((entry) => !entry.obsolete && entry.key === key);
    if (!table) return null;
    return (await guard.tableAs(ctx, table.id, { forWrite })).table;
  }
  const fieldOf = (table, key) => table.fields.find((field) => !field.obsolete && field.key === key);
  const idsOf = (table) => new Map(table.fields.filter((field) => !field.obsolete).map((field) => [field.key, field.id]));
  const shapeOf = (shapes, table) => shapes.get(table.key);

  /**
   * The match a fill `by` sets a link to, for the record the alias `r` names: the id of the linked table's live record
   * whose `by` field holds the words in the record's `sourceSlot` (case and spaces around them aside), the earliest made
   * of those that do, as a subquery (`{ query }`: a query builder answered by itself would run). The linked table is held to
   * the person's fences as a read.
   */
  async function matchOf(ctx, tables, field, by, sourceSlot) {
    const linkedTable = tables.find((entry) => !entry.obsolete && entry.id === field.options?.target);
    const linked = linkedTable ? await tableOf(ctx, tables, linkedTable.key, false) : null;
    const words = linked ? fieldOf(linked, by) : null;
    if (!words) throw new GateError(409, `${field.label} links to no table with a field "${by}" to find it by.`, { code: "apps_upgrade_link_unmatched" });
    const api = await apiFor(ctx, tables, linked);
    const adapter = api.knex.helpers.getStorageAdapter(linked.id);
    const db = ctx.txOptions.trx;
    const id = `o.${adapter.getIdColumn()}`;
    const query = adapter.buildBaseQuery({ transaction: db, tableAlias: "o" })
      .select(db.raw("??::text", [id]))
      .whereNull(`o.${adapter.translateColumn(OBSOLETE)}`)
      .whereRaw("lower(btrim(??)) = lower(btrim(??))", [`o.${adapter.translateColumn(words.id)}`, `r.${sourceSlot}`])
      .orderBy(id)
      .limit(1);
    return { query };
  }

  /**
   * A fill's UPDATE (`query` setting `set`, the field's `value` and its links' columns returned) and what follows it: each
   * record filled gets its audit entry, the field from empty to `filledValue(row)`, and the roll-ups over it follow. `id` is
   * the id column as the query names it, `slot` a field's column. Answers the fill's counts.
   */
  async function runFill(ctx, { api, tables, table, field, query, set, id, slot, filledValue = (row) => row.value }) {
    const links = table.fields.filter((entry) => entry.type === "link" && !entry.obsolete);
    const returned = await query.update(set).returning([
      { id },
      { value: slot(field.id) },
      ...links.map((link) => ({ [`l_${link.id}`]: slot(link.id) }))
    ]);
    const rows = returned.map((row) => ({ id: String(row.id), value: filledValue(row), links: Object.fromEntries(links.map((link) => [link.id, row[`l_${link.id}`] ?? null])) }));
    await audited(ctx, table, rows.map((row) => ({ id: row.id, changes: { [field.id]: [null, row.value] } })), ctx.txOptions);
    await followed(ctx, api, tables, table, rows.map((row) => [row.links, row.links]), ctx.txOptions);
    return { fill: `${table.label}: ${field.label}`, filled: rows.length };
  }

  /**
   * One fill, in one statement: the field set where it's empty (and its source isn't), on live records `where` keeps; with
   * `by`, a link set to the linked record its source's words name, where one does; with `daysBefore`, the source date that
   * many days before; with `from` a list, the key (keyed).
   */
  async function fill(ctx, tables, shapes, step) {
    if (Array.isArray(step.from)) return keyed(ctx, tables, shapes, step);
    const table = await tableOf(ctx, tables, step.table, true);
    const field = fieldOf(table, step.field);
    const api = await apiFor(ctx, tables, table);
    const db = ctx.txOptions.trx;
    const adapter = api.knex.helpers.getStorageAdapter(table.id);
    // The records a live record of `unlinkedBy`'s table links to are left out; a home without the table has none.
    const linking = step.unlinkedBy ? await tableOf(ctx, tables, step.unlinkedBy.table, false) : null;
    const aliased = step.by !== undefined || Boolean(linking);
    const alias = aliased ? "r." : "";
    const slot = (fieldId) => `${alias}${fieldId === "id" ? adapter.getIdColumn() : adapter.translateColumn(fieldId)}`;
    const source = step.from === undefined ? null : fieldOf(table, step.from);
    const value = source ? null : cleanValueOf(field, step.value);
    const match = step.by === undefined ? null : (await matchOf(ctx, tables, field, step.by, adapter.translateColumn(source.id))).query;
    // A date that many whole days before the source's, kept as its YYYY-MM-DD text, as a rule's addDays keeps it.
    const days = step.daysBefore === undefined ? null : fieldOf(table, step.daysBefore);
    const shifted = days
      ? db.raw("to_char(substr(??, 1, 10)::date - greatest(least(trunc(coalesce(??::float8, 0)), ?), ?)::int, 'YYYY-MM-DD')", [slot(source.id), slot(days.id), DAYS_MOST, -DAYS_MOST])
      : null;
    const set = match
      ? { [adapter.translateColumn(field.id)]: db.raw("(?)", [match]) }
      : shifted ? { [adapter.translateColumn(field.id)]: shifted }
        : source ? { [adapter.translateColumn(field.id)]: db.ref(slot(source.id)) } : adapter.toStorageRow({ [field.id]: value });
    const query = adapter.buildBaseQuery({ transaction: db, ...(aliased ? { tableAlias: "r" } : {}) }).whereNull(slot(OBSOLETE)).whereNull(slot(field.id));
    if (source) query.whereNotNull(slot(source.id));
    if (match) query.whereExists(match);
    if (linking) {
      const link = fieldOf(linking, step.unlinkedBy.link);
      const linkingAdapter = (await apiFor(ctx, tables, linking)).knex.helpers.getStorageAdapter(linking.id);
      query.whereNotExists(linkingAdapter.buildBaseQuery({ transaction: db, tableAlias: "u" })
        .select(db.raw("1"))
        .whereNull(`u.${linkingAdapter.translateColumn(OBSOLETE)}`)
        .whereRaw("??::text = ??::text", [`u.${linkingAdapter.translateColumn(link.id)}`, slot("id")]));
    }
    const where = step.where ? whereOf(shapeOf(shapes, table), step.where, idsOf(table)) : null;
    if (where) query.where((builder) => applyPlan(builder, where.plan, where, slot, db));
    // A constant is audited as the field cleaned it; a value from another field as the update returned it.
    const filledValue = (row) => (source ? row.value : value);
    return runFill(ctx, { api, tables, table, field, query, set, id: adapter.getIdColumn(), slot, filledValue });
  }

  /**
   * A key fill, in one statement: a unique text field set to the record's `from` fields' values joined by ":", on the live
   * records `where` keeps whose fields are all filled, where it's empty and the key is free: no other live record (of the
   * same person, on a table that's each person's own) shares it or holds it already, case aside, as the gate compares a
   * unique field. Records sharing a key keep it empty, all of them, for the person to sort out; none is removed.
   */
  async function keyed(ctx, tables, shapes, step) {
    const table = await tableOf(ctx, tables, step.table, true);
    const field = fieldOf(table, step.field);
    const sources = step.from.map((key) => fieldOf(table, key));
    const api = await apiFor(ctx, tables, table);
    const db = ctx.txOptions.trx;
    const adapter = api.knex.helpers.getStorageAdapter(table.id);
    const column = (fieldId) => (fieldId === "id" ? adapter.getIdColumn() : adapter.translateColumn(fieldId));
    const slot = (fieldId) => `r.${column(fieldId)}`;
    // The fields' values as text, joined by ":", one field at a time.
    const keyOf = (alias) => sources.map((source) => `${alias}.${column(source.id)}`)
      .reduce((joined, slotOf) => (joined ? db.raw("? || ':' || ??::text", [joined, slotOf]) : db.raw("??::text", [slotOf])), null);
    const owner = ownerFieldOf(table);
    const other = adapter.buildBaseQuery({ transaction: db, tableAlias: "o" })
      .select(db.raw("1"))
      .whereNull(`o.${column(OBSOLETE)}`)
      .whereRaw("?? <> ??", [`o.${adapter.getIdColumn()}`, slot("id")])
      .where((either) => either
        .whereRaw("lower(?) = lower(?)", [keyOf("o"), keyOf("r")])
        .orWhereRaw("lower(??) = lower(?)", [`o.${column(field.id)}`, keyOf("r")]));
    if (owner) other.whereRaw("?? is not distinct from ??", [`o.${column(owner.id)}`, slot(owner.id)]);
    const query = adapter.buildBaseQuery({ transaction: db, tableAlias: "r" }).whereNull(slot(OBSOLETE)).whereNull(slot(field.id)).whereNotExists(other);
    for (const source of sources) query.whereNotNull(slot(source.id));
    const where = step.where ? whereOf(shapeOf(shapes, table), step.where, idsOf(table)) : null;
    if (where) query.where((builder) => applyPlan(builder, where.plan, where, slot, db));
    return runFill(ctx, { api, tables, table, field, query, set: { [column(field.id)]: keyOf("r") }, id: slot("id"), slot });
  }

  /**
   * One copy: the source's live records `where` keeps, read at once (at most COPY_MAX, refused past it), then made in
   * `to` in AnyAPI's batches with their audit entries together, and the sources marked in one statement. `carried` maps
   * each earlier copy of the upgrade (`from` → `to`) and its records' ids, for links to them.
   */
  async function copy(ctx, tables, shapes, step, carried) {
    const source = await tableOf(ctx, tables, step.from, Boolean(step.markSource));
    const target = await tableOf(ctx, tables, step.to, true);
    if (!source) return { copy: `${step.from} to ${target.label}`, copied: 0, marked: 0, note: `This home has no ${step.from}, so there was nothing to copy.` };
    const sourceApi = await apiFor(ctx, tables, source);
    const targetApi = await apiFor(ctx, tables, target);
    const trx = ctx.txOptions.trx;
    const where = step.where ? whereOf(shapeOf(shapes, source), step.where, idsOf(source)) : null;
    // A record's id is a number AnyAPI keeps as text, which sorts "100" before "99": the copies are made in the sources'
    // number order, all read at once.
    const { data: read } = await sourceApi.resources[source.id].query(
      { pageSizeLimit: COPY_MAX + 1, queryParams: { page: { size: COPY_MAX + 1 } }, transaction: trx },
      { where }
    );
    const rows = read.sort((one, other) => Number(one.id) - Number(other.id));
    if (rows.length > COPY_MAX) {
      throw new GateError(409, `It would copy more than ${COPY_MAX.toLocaleString("en")} records of ${source.label} to ${target.label}, and a step copies at most ${COPY_MAX.toLocaleString("en")}: narrow it with a where, and copy the rest in another step.`, {
        code: "apps_upgrade_copy_too_many",
        params: { from: source.label, to: target.label, max: COPY_MAX }
      });
    }
    const valueFor = (toField, given, row) => {
      if (given === "id") return carried.get(`${source.id}>${toField.options.target}`)?.get(String(row.id)) ?? String(row.id);
      if (typeof given === "string") {
        const from = fieldOf(source, given);
        const value = row[from.id] ?? null;
        // A link to a record an earlier copy copied goes to its copy.
        const mapped = from.type === "link" && value !== null ? carried.get(`${from.options.target}>${toField.options.target}`)?.get(String(value)) : null;
        return mapped ?? value;
      }
      return given && typeof given === "object" && !Array.isArray(given) ? given.value : given;
    };
    const checked = rows.map((row) => cleanRecord(target, Object.fromEntries(Object.entries(step.values).map(([key, given]) => {
      const toField = fieldOf(target, key);
      return [toField.id, valueFor(toField, given, row)];
    })), { creating: true }));
    const taken = await uniqueTakenIn(targetApi, target, checked, ctx.txOptions);
    if (taken.length) throw taken[0].error;
    // Each copy's sum and count roll-ups start at 0, as a record made any other way (rollups.js rollupStarts).
    const starts = rollupStarts(target);
    const data = checked.map((values) => ({ ...values, ...starts }));
    const created = checked.length
      ? (await targetApi.resources[target.id].postMany({ data, returning: "minimal", transaction: trx }, { includeObsolete: true })).data
      : [];
    const made = new Map(rows.map((row, index) => [String(row.id), String(created[index].id)]));
    carried.set(`${source.id}>${target.id}`, made);
    await audited(ctx, target, checked.map((values, index) => ({
      id: String(created[index].id),
      action: "create",
      changes: fromNothing(values)
    })), ctx.txOptions);
    const copies = checked.map((values, index) => [null, { ...values, id: created[index].id }]);
    await followed(ctx, targetApi, tables, target, copies, ctx.txOptions);
    let marked = 0;
    if (step.markSource && rows.length) {
      const values = cleanRecord(source, step.markSource);
      const adapter = sourceApi.knex.helpers.getStorageAdapter(source.id);
      const ids = rows.map((row) => String(row.id));
      const changed = await adapter.buildBaseQuery({ transaction: trx }).whereIn(adapter.getIdColumn(), ids)
        .update(adapter.toStorageRow(values)).returning([{ id: adapter.getIdColumn() }]);
      marked = changed.length;
      const before = new Map(rows.map((row) => [String(row.id), row]));
      await audited(ctx, source, changed.map((row) => ({
        id: String(row.id),
        changes: fromTo(before.get(String(row.id)), values)
      })), ctx.txOptions);
    }
    return { copy: `${source.label} to ${target.label}`, copied: checked.length, marked };
  }

  /**
   * One own step (D-145, the review's Q20): each record without a person of its own (put away ones too) becomes the
   * person's who made it, or whom a bot or script made it for, by its audit trail's create, in one statement; those whose
   * create names no person (a job's whose person left, a bot's before audits named its person) the person's running it,
   * in another; then the Whose field becomes the table's
   * owner field. A stored total adding the table up onto a table everyone shares would show everyone a sum of each
   * person's own, so it's refused first (as making such a roll-up is, apps_rollup_personal); a table an earlier step of the
   * same run made each person's own (`owned`, ids) isn't one everyone shares (Habits' Ticks, adding up Habit checks).
   */
  async function own(ctx, tables, step, owned = new Set()) {
    const table = await tableOf(ctx, tables, step.table, true);
    const total = tables
      .filter((other) => !other.obsolete && other.id !== table.id && !isPersonal(other) && !owned.has(other.id))
      // A day roll-up (D-334) is worked out for each reader from their own records, so it doesn't stand in the way.
      .flatMap((other) => other.fields.filter((field) => !field.obsolete && field.options?.rollup?.from === table.id && !isDayRollup(field))
        .map((field) => ({ other, field })))[0];
    if (total) {
      const sum = `${whoseWords(total.other.label)} ${total.field.label} adds up ${table.label}, a stored total everyone sees`;
      throw new GateError(409, `${sum}, so ${table.label} can't be each person's own: remove that roll-up first.`, {
        code: "apps_upgrade_own_rollup",
        params: { table: table.label, from: total.other.label, field: total.field.label }
      });
    }
    const { person } = await guard.whoOf(ctx);
    if (!person) {
      throw new GateError(403, `Only someone of this home makes ${table.label} each person's own.`, { code: "apps_upgrade_own_nobody", params: { table: table.label } });
    }
    const field = fieldOf(table, OWNER_KEY);
    const api = await apiFor(ctx, tables, table);
    const db = ctx.txOptions.trx;
    const adapter = api.knex.helpers.getStorageAdapter(table.id);
    const slot = adapter.translateColumn(field.id);
    const { query: maker } = await makerOf(ctx, table, `r.${adapter.getIdColumn()}`);
    const unowned = () => adapter.buildBaseQuery({ transaction: db, tableAlias: "r" }).whereNull(`r.${slot}`);
    const returned = [{ id: adapter.getIdColumn() }, { whose: slot }];
    const made = await unowned().whereExists(maker)
      .update({ [slot]: db.raw("(?)", [maker]) })
      .returning(returned);
    const rest = await unowned().update({ [slot]: person }).returning(returned);
    const rows = [...made, ...rest];
    const changes = rows.map((row) => ({ id: String(row.id), changes: { [field.id]: [null, String(row.whose)] } }));
    await audited(ctx, table, changes, ctx.txOptions);
    await makeOwner(ctx, table, field, ctx.txOptions);
    owned.add(table.id);
    return { own: table.label, owned: rows.length, givenToYou: rest.length };
  }

  /**
   * One clear step: the named fields emptied on every record of the table that holds any of them, put away ones too, in
   * one statement, held to the person's fences as a change of the table; then, in another, their values blanked in the
   * table's history, each entry that held one still saying the field changed, as [null, null]. Each record emptied is
   * audited as those fields going from empty to empty: what they held is never written again.
   */
  async function clear(ctx, tables, step) {
    const table = await tableOf(ctx, tables, step.table, true);
    const fields = step.fields.map((key) => fieldOf(table, key));
    await blankHistory(ctx, table, fields.map((field) => field.id), ctx.txOptions);
    const api = await apiFor(ctx, tables, table);
    const adapter = api.knex.helpers.getStorageAdapter(table.id);
    const links = table.fields.filter((entry) => entry.type === "link" && !entry.obsolete);
    const query = adapter.buildBaseQuery({ transaction: ctx.txOptions.trx })
      .where((any) => fields.forEach((field) => any.orWhereNotNull(adapter.translateColumn(field.id))));
    const returned = await query.update(Object.fromEntries(fields.map((field) => [adapter.translateColumn(field.id), null])))
      .returning([{ id: adapter.getIdColumn() }, ...links.map((link) => ({ [`l_${link.id}`]: adapter.translateColumn(link.id) }))]);
    const rows = returned.map((row) => ({ id: String(row.id), links: Object.fromEntries(links.map((link) => [link.id, row[`l_${link.id}`] ?? null])) }));
    await audited(ctx, table, rows.map((row) => ({ id: row.id, changes: Object.fromEntries(fields.map((field) => [field.id, [null, null]])) })), ctx.txOptions);
    await followed(ctx, api, tables, table, rows.map((row) => [row.links, row.links]), ctx.txOptions);
    return { clear: `${table.label}: ${fields.map((field) => field.label).join(", ")}`, cleared: rows.length };
  }

  /**
   * One optional step (D-169 amended): the field no longer required, its records as they are, its other checks kept; held to
   * the person's fences as a change of the table. One already optional stays so (`relaxed: 0`).
   */
  async function optional(ctx, tables, step) {
    const table = await tableOf(ctx, tables, step.table, true);
    const field = fieldOf(table, step.field);
    const relaxed = await makeOptional(ctx, table, field, ctx.txOptions);
    return { optional: `${table.label}: ${field.label}`, relaxed: relaxed ? 1 : 0 };
  }

  /**
   * Runs `steps` on the home's records as the ctx's person, in order, in the ctx's transaction (`ctx.txOptions`) or one
   * of its own: all of them, or, at the first that fails, none (a GateError naming the step and why, with what the steps
   * before it did, `params.done`). They're checked against the home's tables first, and `writable` (a table → why it
   * can't be changed, or null) narrows what they change. A `dryRun` runs them and undoes them, answering the same counts.
   * Answers `{ steps }`, each step's counts.
   * @param {object} ctx a gate ctx
   * @param {object[]} steps
   * @param {{ dryRun?: boolean, writable?: (table: object) => string | null }} [how]
   */
  async function run(ctx, steps, { dryRun = false, writable = () => null } = {}) {
    const tables = await loadTables(ctx.options);
    const shapes = homeShapes(tables);
    const problems = stepProblems(steps, shapes, { writable, fromMissing: "skip" });
    if (problems.length) {
      throw new GateError(400, `These steps can't run on this home's tables: ${problems.slice(0, 5).join(" ")}`, {
        code: "apps_upgrade_steps_invalid",
        params: { problems: problems.slice(0, 20) }
      });
    }
    const work = async (txOptions) => {
      const inside = { ...ctx, options: txOptions, txOptions };
      const done = [];
      const carried = new Map();
      // The tables this run made each person's own, which the tables read before it still show as everyone's.
      const owned = new Set();
      for (const [index, step] of steps.entries()) {
        try {
          if (step.own) done.push(await own(inside, tables, step.own, owned));
          else if (step.optional) done.push(await optional(inside, tables, step.optional));
          else if (step.clear) done.push(await clear(inside, tables, step.clear));
          else if (step.fill) done.push(await fill(inside, tables, shapes, step.fill));
          else done.push(await copy(inside, tables, shapes, step.copy, carried));
        } catch (error) {
          // Only a refusal (a 4xx) is the step's to explain; the server's own failure (the database gone) stays itself.
          if (!isRefusal(error)) throw error;
          const why = error.message;
          throw new GateError(error.statusCode, `Step ${index + 1} (${stepWords(step, shapes)}) failed: ${why}`, {
            code: "apps_upgrade_step_failed",
            params: { step: index + 1, what: stepWords(step, shapes), why, done }
          });
        }
      }
      if (dryRun) throw new DryRun(done);
      return { steps: done };
    };
    try {
      if (ctx.txOptions && !dryRun) return await work(ctx.txOptions);
      const ran = await withTransaction(ctx, work);
      // A table made personal, or a field optional, reads so only once its run committed (in a caller's transaction, the
      // caller drops them).
      if (steps.some((step) => step.own || step.optional)) await tablesChanged(ctx.options);
      return ran;
    } catch (error) {
      if (error instanceof DryRun) return { dryRun: true, steps: error.done };
      throw error;
    }
  }

  return Object.freeze({ run });
}

/**
 * The data gate's `upgrade(ctx, steps, how)` (createDataUpgrades' run), given the gate's own parts: never a visitor's,
 * nor on a draft's practice copy. Each change's audit entries are written together, and its table's notice once.
 * @param {object} gate registry, repository, guard, apiFor, withTransaction, auditEvents, auditRow, dataChanged, followed,
 *   uniqueTakenIn
 */
export function gateUpgrades(gate) {
  const { registry, repository, guard, apiFor, withTransaction, auditEvents, auditRow, dataChanged, followed, uniqueTakenIn } = gate;
  async function audited(ctx, table, rows, txOptions) {
    if (!rows.length) return;
    const entries = rows.map((row) => auditRow(ctx, table.id, row.id, row.action || "update", row.changes));
    await auditEvents.createMany(entries, { ...txOptions, returning: "none" });
    await dataChanged(txOptions, ctx, table);
  }
  const loadTables = (options) => registry.loadTables(options);
  const owning = {
    makeOwner: (ctx, table, field, txOptions) => registry.makeOwner(ctx.actor, table.id, field.id, txOptions),
    tablesChanged: (options) => registry.changed(options),
    makerOf: (ctx, table, id) => repository.recordMaker(table.id, id, ctx.options)
  };
  const makeOptional = (ctx, table, field, txOptions) => registry.makeOptional(ctx.actor, table.id, field.id, txOptions);
  // A clear's fields blanked in the table's history: each entry that held a value for one says it changed, as [null, null].
  const blankHistory = (ctx, table, fieldIds, txOptions) => auditEvents.patchWhere(
    { tableId: table.id, holdsAny: fieldIds },
    {
      changes: auditEvents.raw(
        "?? || coalesce((select jsonb_object_agg(held.id, '[null, null]'::jsonb) from jsonb_array_elements_text(?::jsonb) as held(id) where jsonb_exists(??, held.id)), '{}'::jsonb)",
        [auditEvents.column("changes", ""), JSON.stringify(fieldIds), auditEvents.column("changes", "")]
      )
    },
    { ...txOptions, returning: "count" }
  );
  const parts = { loadTables, guard, apiFor, withTransaction, audited, blankHistory, followed, uniqueTakenIn, owning, makeOptional };
  const upgrades = createDataUpgrades(parts);
  return async function upgrade(ctx, steps, how) {
    refuse(ctx);
    if (ctx.practice) throw new GateError(409, "An upgrade moves the home's own records, never a draft's practice copy.", { code: "apps_upgrade_practice" });
    return upgrades.run(ctx, steps, how);
  };
}
