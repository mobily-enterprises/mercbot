import { randomBytes } from "node:crypto";
import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { findDuplicateEntryError } from "@jskit-ai/database-runtime/shared";
import { passedOn } from "@jskit-ai/resource-runtime/server";
import { CALCULATED_TYPES, ROLLUP_MEASURES, checkCalculated, isCalculated, isRollup, isSequence } from "../shared/calculated.js";
import { tableFormulaToIds } from "../shared/definitions.js";
import { DAY_MEASURES, dayRollupProblem, isDayRollup } from "../shared/dayRollups.js";
import { isFileField } from "../shared/formulas.js";
import { LOOKUP_SHOWS, isLookup, lookupChainProblem } from "../shared/lookups.js";
import { MULTIPLE_TYPES, isMultiple } from "../shared/multiple.js";
import { STORAGE_TYPES, fieldStorage, uniqueViolationOf } from "./anyapi.js";
import { homeIdOf } from "./callOptions.js";
import { amountInDatabase, fillRollup, rollupWhere } from "./rollups.js";
import { ACCESS_LEVELS, OWNER_KEY, changeWithinRead, isPersonal, ownerFieldOf } from "../shared/tableAccess.js";
import { CASELESS_TYPES, LIMITED_TYPES, PATTERN_TYPES, UNIQUE_TYPES, patternProblem } from "../shared/fieldChecks.js";
import { cleanMoves, stampsByIds } from "../shared/choiceMoves.js";
import { REMIND_MEMBERS, cleanRemind } from "../shared/reminders.js";
import { cleanValueOf } from "./validate.js";
import { defaultOfField, ratingMax } from "./fieldDefaults.js";
import { choiceValue, lookProblem, splitChoices } from "../shared/choiceLooks.js";
import { INDEXED_SLOTS, SLOTS } from "./schema.js";
import { loadTables, toField } from "./tables.js";
import { LAYER_LINKS, layerTableOf } from "./tableCatalog.js";
import { changeTogether, createdOptions, noOverlapChanger, repeatChanger, repeatOf, replaceTableChecks } from "./tableOptions.js";

// Tables and fields of a home (D-35). Ids are permanent; keys (what the Builder writes) and labels
// (what people see) can change. Nothing is deleted: tables and fields are marked obsolete.

/** The field types a table has, in the order the Builder is told them: the stored ones, then a lookup (D-334). */
export const FIELD_TYPES = [...Object.keys(STORAGE_TYPES), "lookup"];
const KEY = /^[a-z][a-z0-9_]{0,63}$/u;
// Names a formula reads besides fields, and the formula language's own reserved words and type names, can't be field
// or table names (a field "namespace" or "list" would make every formula over its table fail to check).
const RESERVED = new Set([
  "id", "obsolete_at", "state", "params", "data", "row", "form", "user", "today", "now", "me", "visitor",
  "as", "break", "const", "continue", "else", "for", "function", "if", "import", "let", "loop", "package", "namespace",
  "return", "var", "void", "while", "in", "true", "false", "null",
  "list", "map", "int", "uint", "double", "bool", "string", "bytes", "null_type", "type", "optional", "google"
]);

/** A refusal of a change to a home's tables, fields or apps, answered with its status, message and code. */
export class RegistryError extends AppError {
  /**
   * @param {number} status The HTTP status the route answers with.
   * @param {string} message The sentence the person sees.
   * @param {{ code: string, params?: object }} options The refusal's own code, and the values its sentence names.
   */
  constructor(status, message, options) {
    super(status, message, options);
    this.name = "RegistryError";
  }
}

/**
 * A personal table's owner field (D-145) keeps each record its person's, so it is never removed: without it, everyone
 * would reach every record.
 */
export function keepOwnerField(field, table) {
  if (field.options?.owner !== true) return;
  throw new RegistryError(409, `${field.label} says whose each ${table.label} record is, so it stays.`, {
    code: "apps_personal_owner_kept",
    params: { field: field.label, table: table.label }
  });
}

/**
 * A field a layer keeps (D-252: an event's title and times, a contact's name and emails), or one linking a calendar or
 * book or a record to one (tableCatalog.js LAYER_LINKS), is never removed or renamed, by any app or person: the layer
 * fills it, and every app built on the table reads it; a link field gone and another of its name added would be one the
 * layers' locks don't read. Nor does it take checks of its own, which would refuse what its provider sends and stop the
 * layer's sync (`outcome`: what the refusal says can't happen).
 */
export function keepLayerField(field, table, outcome = "can't be removed or renamed") {
  const kept = layerTableOf(table.key);
  const linking = Object.hasOwn(LAYER_LINKS, table.key) ? LAYER_LINKS[table.key] : null;
  if (!kept?.managed.includes(field.key) && !linking?.fields.includes(field.key)) return;
  const layer = (kept?.layer ?? linking.layer) === "calendars" ? "calendar" : "contacts";
  throw new RegistryError(409, `${field.label} is kept by the ${layer} layer, so it ${outcome}.`, {
    code: "apps_field_layer_kept",
    params: { field: field.label, table: table.label }
  });
}

// Each table's places for values in AnyAPI's shared record table, by the kind of value they hold (schema.js): a field
// takes one for good, removed fields' included. The field types each kind of place holds, as a refusal names them.
const SLOT_KINDS = {
  string: "text, email, phone, choice, person, web address, long text or time",
  number: "number, money, rating or duration",
  boolean: "yes/no",
  date: "date or date and time",
  json: "tags, file or picture"
};

/** A choice field's moves refused (D-334), naming the field and what's wrong with them. */
const movesRefused = (key, problem) =>
  new RegistryError(400, `${key}'s moves: ${problem}`, { code: "apps_field_moves_invalid", params: { field: key, problem } });

/**
 * A field whose moves stamp dates (D-334) with each stamp's field by id, among `fields`, the table's as they will be
 * (shared/choiceMoves.js stampsByIds), refused when one names no date field; `field` itself is changed in place.
 */
function withStamps(field, fields) {
  if (!field.options?.moves?.stamp) return field;
  const { moves, problem } = stampsByIds(field.options.moves, fields);
  if (problem) throw movesRefused(field.key, problem);
  field.options.moves = moves;
  return field;
}

/**
 * A date-and-time field that reminds (D-334) with its reminder's person field by id, among `fields`, the table's as they
 * will be (named by key or, stored, by id), refused when it names no person field; "members" stays. Changed in place.
 */
function withReminder(field, fields) {
  const remind = field.options?.remind;
  if (!remind || remind.who === REMIND_MEMBERS) return field;
  const person = fields.find((entry) => !entry.obsolete && entry.type === "person" && (entry.key === remind.who || entry.id === remind.who));
  if (!person) {
    throw new RegistryError(400, `${field.key}'s reminder goes to "${REMIND_MEMBERS}" or a person field of the table, and there's no person field "${remind.who}".`, {
      code: "apps_field_remind_invalid",
      params: { field: field.key, who: remind.who }
    });
  }
  field.options.remind = { ...remind, who: person.id };
  return field;
}

/** AnyAPI's refusal of a field past its table's places for that kind of value, as the person's refusal; else the error. */
function slotsFull(error, tableKey) {
  for (let cause = error; cause; cause = cause.cause) {
    const found = cause.slotsExhausted && /No available (indexed )?(\w+) slots/u.exec(String(cause.message));
    // Links take the indexed text places (D-130).
    if (found?.[1] && found[2] === "string") {
      return new RegistryError(409, `Table "${tableKey}" has no room for another link: a table holds ${INDEXED_SLOTS.string} links at most, removed ones included.`, {
        code: "apps_table_slots_full",
        params: { table: tableKey, kinds: "link", max: INDEXED_SLOTS.string }
      });
    }
    const pool = found && !found[1] ? found[2] : null;
    if (pool && SLOT_KINDS[pool]) {
      return new RegistryError(409, `Table "${tableKey}" has no room for another ${SLOT_KINDS[pool]} field: a table holds ${SLOTS[pool]} of them at most, removed ones included.`, {
        code: "apps_table_slots_full",
        params: { table: tableKey, kinds: SLOT_KINDS[pool], max: SLOTS[pool] }
      });
    }
  }
  return error;
}

/** A table's key already a live table's, as createTable refuses it. */
const keyTaken = (key) => new RegistryError(409, `There is already a table called "${key}".`, { code: "apps_table_key_taken", params: { key } });

export const newId = (prefix) => `${prefix}_${BigInt(`0x${randomBytes(10).toString("hex")}`).toString(36).padStart(16, "0").slice(0, 16)}`;

function cleanKey(key, what) {
  const value = String(key || "").trim().toLowerCase();
  if (!KEY.test(value)) {
    throw new RegistryError(400, `${what} "${key}" must start with a letter and use only a–z, 0–9 and _ (up to 64).`, {
      code: "apps_key_invalid",
      params: { what, key }
    });
  }
  if (RESERVED.has(value)) {
    throw new RegistryError(400, `${what} "${value}" is reserved.`, { code: "apps_key_reserved", params: { what, key: value } });
  }
  return value;
}

/** The refusal of a required file or picture field: its file goes on once the record exists (D-130). */
// A table's unique fields, one-to-one links included (D-140, amended 2026-12-17): each takes one of the record store's
// unique keys, of which a table has 5 (json-rest-api's UNIQUE_KEY_COUNT).
export const UNIQUE_MAX = 5;
/** Refuses `fields` (a table's, as they would be) holding more unique ones than a table keeps, in plain words. */
function roomForUnique(tableKey, fields) {
  const count = fields.filter((field) => field.options?.unique && !field.obsolete && !field.obsoleteAt).length;
  if (count <= UNIQUE_MAX) return;
  throw new RegistryError(400, `A table can have at most ${UNIQUE_MAX} unique fields (one-to-one links included), and ${tableKey} would have ${count}.`, {
    code: "apps_field_unique_too_many",
    params: { table: tableKey, max: UNIQUE_MAX, count }
  });
}

/** A field's `multiple` refused (D-334), in the words given. */
const multipleRefused = (message) => new RegistryError(400, message, { code: "apps_field_multiple_invalid" });

/**
 * Whether a field being made holds several (D-334): `multiple` (or its options') true, only for the types that may.
 * Its values are kept as a list, so it is chosen as the field is made, for good.
 */
function multipleOf(type, input) {
  if ((input.multiple ?? input.options?.multiple) !== true) return false;
  if (!MULTIPLE_TYPES.includes(type)) throw multipleRefused(`A ${type} field can't hold several: only ${new Intl.ListFormat("en", { type: "conjunction" }).format(MULTIPLE_TYPES)} fields can.`);
  return true;
}

const fileRequired = (type) =>
  new RegistryError(400, `A ${type === "image" ? "picture" : "file"} field can't be required: its file goes on once the record exists.`, {
    code: "apps_file_required"
  });

// A sequence field's settings (D-334): a prefix of at most this many characters, a start from 0, and a width of at most
// SEQUENCE_PAD_MAX digits.
const SEQUENCE_PREFIX_MAX = 20;
const SEQUENCE_PAD_MAX = 12;
const SEQUENCE_START_MAX = 10 ** 12;

/**
 * A sequence field's options (D-334) as given (`input` or its `options`), cleaned: `prefix` ("INV-"), `start` (the first
 * record's number, 1 when left out) and `pad` (the number's width in digits, zeros in front), each kept only when given,
 * so a field stored with none numbers from 1. It has none of the checks a typed field has: the gate fills it in.
 */
function sequenceOptions(input) {
  const given = (key) => input[key] ?? input.options?.[key];
  const fail = (problem) => {
    throw new RegistryError(400, `A sequence field ${problem}`, { code: "apps_sequence_invalid", params: { problem } });
  };
  for (const check of ["required", "unique", "min", "max", "pattern"]) {
    if (given(check) !== undefined && given(check) !== null && given(check) !== false) fail(`can't have ${check}: the app numbers each record itself.`);
  }
  const out = {};
  const prefix = given("prefix");
  if (prefix !== undefined && prefix !== null && prefix !== "") {
    if (typeof prefix !== "string" || prefix.length > SEQUENCE_PREFIX_MAX) fail(`has a prefix of at most ${SEQUENCE_PREFIX_MAX} characters.`);
    out.prefix = prefix;
  }
  const whole = (key, most) => {
    const value = given(key);
    if (value === undefined || value === null || value === "") return;
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < 0 || number > most) fail(`has a ${key} that is a whole number from 0 to ${most.toLocaleString("en")}.`);
    out[key] = number;
  };
  whole("start", SEQUENCE_START_MAX);
  whole("pad", SEQUENCE_PAD_MAX);
  return out;
}

/** A key like "work_phone" reads as "Work phone" when no label is given. */
export const humanize = (key) => String(key).replace(/_+/gu, " ").replace(/^./u, (first) => first.toUpperCase());
const cleanLabel = (label, key) => String(label || humanize(key)).trim().slice(0, 120) || humanize(key);

// Every screen query, record call, script call, watch claim and import row looks a home's tables up,
// so each server keeps them per home instead of reading app_tables and app_fields (2 queries) every
// time. A change made here drops them at once; the "apps-registry" notice it publishes drops them on
// every other server (D-15). A notice lost while the notices connection reconnects can leave them
// stale for at most TRUST_MS, as AnyAPI's own schema checks bound its instances (anyapi.js).
const TRUST_MS = 5000;
const MAX_HOMES = 500;

/** Cached tables are shared by every caller on the server, so nothing may change them in place. */
export function frozen(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const entry of Object.values(value)) frozen(entry);
    Object.freeze(value);
  }
  return value;
}

/**
 * The home's own row, held shared until the transaction ends, first in a transaction that locks or changes its apps or tables,
 * so it takes the rows in the order the home's delete does: the home, then what cascades from it. One that took an
 * app first and its home last (publishing's audit row names the home) deadlocked with a delete of the home while its
 * starter apps were being added (D-130). Now the delete waits for the transaction, or the transaction finds the home
 * gone. Shared, so the home's other apps work goes on beside it.
 */
export const holdHomeOf = (homes) => (txOptions) => homes.lock(homeIdOf(txOptions), { ...passedOn(txOptions), lockMode: "share" });

/**
 * A field no longer required (D-169 amended, 2026-12-12), the registry's `makeOptional`: only for a template's upgrade
 * whose new version no longer requires it (dataUpgrades.js optional), in the update's transaction, whose caller drops the
 * cached tables once that commits. It only relaxes: its other checks stay, and nothing is ever made required here.
 * Audited as changeChecks is; one already optional stays as it is (answers false).
 * @param {{ appFields: object, audit: Function }} registry the registry's fields handle and its audit
 */
async function relaxRequired({ appFields, audit }, actor, tableId, fieldId, txOptions) {
  const record = await appFields.get(String(fieldId), {}, { ...txOptions, missing: "skip" });
  if (!record || record.obsoleteAt || record.tableId !== tableId) throw new RegistryError(404, "No such field.", { code: "apps_field_not_found" });
  if (!record.options?.required) return false;
  const { required: _required, ...options } = record.options;
  await appFields.patch(record.id, { options }, { ...txOptions, returning: "none" });
  await audit(actor, record.tableId, { changedChecks: { id: record.id, key: record.key, from: record.options, to: options } }, txOptions);
  return true;
}

/** `table` with field `fieldId`'s options as `options`. */
const withOptions = (table, fieldId, options) => ({
  ...table,
  fields: table.fields.map((entry) => (entry.id === fieldId ? { ...entry, options } : entry))
});

/**
 * A field made unique or no longer unique (changeChecks): `table` with its fields as they will be, declared to AnyAPI
 * again in the change's transaction (anyapi.redeclare), which fills every live record's key, or frees the field's. While
 * two live records share a value the database refuses it, answered naming the value and how many hold it (`api`, the
 * home's instance, reads them in the transaction, compared as the key compares: text without case, and on a personal
 * table each person's their own), 409 `apps_field_unique_shared`.
 */
async function declareUnique(anyapi, api, table, record, txOptions) {
  await anyapi.redeclare(homeIdOf(txOptions), table, txOptions).catch(async (error) => {
    const shared = uniqueViolationOf(error);
    if (!shared) throw error;
    const owner = ownerFieldOf(table)?.id ?? null;
    const top = await anyapi.sharedValue(api, table, record.id, { lower: CASELESS_TYPES.has(record.type), owner, txOptions });
    const value = String(top?.value ?? shared.value ?? "");
    const holders = top ? `${top.count} records have` : "more than one record has";
    throw new RegistryError(409, `${record.key} can't be unique yet: ${holders} "${value}". Change them first.`, {
      code: "apps_field_unique_shared",
      params: { field: record.key, value, count: top?.count ?? null }
    });
  });
}

/**
 * A lookup's settings by names (D-334), checked against the home's tables as they are, by ids to store: `link` a live
 * link field of `table` (whose fields are `fields`, its row held, with those added before it in the same change), and
 * `field` a live field of the table it points to that a lookup can show (LOOKUP_SHOWS), never a lookup that reads
 * back to this one, nor further than LOOKUP_DEPTH links. `handles` are the registry's appTables and appFields.
 */
async function checkLookupIn({ appTables, appFields }, table, fields, record, txOptions) {
  const fail = (problem) => {
    throw new RegistryError(400, `A lookup ${problem}`, { code: "apps_lookup_invalid", params: { problem } });
  };
  const link = fields.find((field) => !field.obsolete && field.key === record.options.link && field.type === "link");
  if (!link) fail(`follows a link field of ${table.key} ("link"), and ${table.key} has no link field "${record.options.link}".`);
  if (isMultiple(link)) fail(`follows a link field of ${table.key} ("link") that holds one record, and ${link.key} holds several.`);
  // Every table, read in the change's transaction: the chain may read on through any of them.
  const home = await loadTables({ appTables, appFields }, txOptions);
  // A link to its own table reaches the fields made with this one, and this one too (which then shows itself).
  const target = link.options.target === table.id ? { ...table, fields: [...fields, record] }
    : home.find((entry) => entry.id === link.options.target);
  const shown = target?.fields.find((field) => !field.obsolete && field.key === record.options.field);
  if (!shown) fail(`shows a field of ${target?.key ?? "the table it links to"} ("field"), and ${target?.key} has no field "${record.options.field}".`);
  if (isDayRollup(shown)) fail(`shows a stored field, and ${shown.key} is worked out for today as records are read: show it on ${target.key}.`);
  if (!LOOKUP_SHOWS.includes(shown.type)) {
    const why = `${shown.key} is a ${shown.type} field`;
    fail(`shows a field that reads the same on any record, and ${why}: look up its record's own fields through a lookup on ${target.key}.`);
  }
  const checking = { ...record, options: { link: link.id, field: shown.id } };
  const tables = home.map((entry) => (entry.id === table.id ? { ...entry, fields: [...fields, checking] } : entry));
  const problem = lookupChainProblem(tables, tables.find((entry) => entry.id === table.id), checking);
  if (problem) fail(problem);
  return checking.options;
}

/**
 * Fields added to a table together, each checked as one is: one change however many (a template completing a table,
 * D-130), so the table is read, AnyAPI given their slots and the change told once for them all, and each field costs
 * only its own rows. Answers the fields, in order. All or nothing: a field refused refuses them all.
 * @param {object} parts the registry's own (createRegistry)
 * @param {import("./types.js").Anyapi} parts.anyapi
 * @param {import("@jskit-ai/resource-runtime/server/types").ResourceHandle} parts.appFields
 * @param {import("@jskit-ai/resource-runtime/server/types").ResourceHandle} parts.auditEvents
 * @param {(options: object) => Promise<object[]>} parts.tablesOf the home's tables, as the registry keeps them
 * @param {(tableIdOrKey: string, txOptions: object) => Promise<object>} parts.tableOf a table by id or live key
 * @param {(input: object, txOptions: object) => Promise<{ type: string, options: object }>} parts.validateField
 * @param {(table: object, type: string, input: object, txOptions: object) => Promise<{ rollup: object, child: object }>} parts.checkRollup
 * @param {(table: object, fields: object[], record: object, txOptions: object) => Promise<object>} parts.checkLookup
 * @param {(table: object, fields: object[], checking: object[]) => void} parts.checkFormulas
 * @param {(tableId: string, txOptions: object) => Promise<object>} parts.lockedTable a table with its fields, its row held
 * @param {(tableId: string, txOptions: object) => Promise<object>} parts.lockedHeld lockedTable, its home held first
 * @param {(options: object, how?: { inPlace?: boolean }) => Promise<void>} parts.changed
 */
function createFieldAdding(parts) {
  const { anyapi, appFields, auditEvents, tablesOf, tableOf, validateField, checkRollup, checkFormulas, lockedTable, lockedHeld } = parts;
  const { checkLookup } = parts;
  /** A field's new row, checked: its key free, its type and options, a roll-up's table to add up (`child`). */
  async function fieldOf(table, input, position, taken, txOptions) {
    const key = cleanKey(input?.key, "Field name");
    if (taken.has(key)) {
      const params = { table: table.key, key };
      throw new RegistryError(409, `Table "${table.key}" already has a field "${key}".`, { code: "apps_field_key_taken", params });
    }
    taken.add(key);
    const { type, options } = await validateField(input || {}, txOptions);
    const child = options.rollup ? await checkRollup(table, type, options.rollup, txOptions) : null;
    if (child) options.rollup = child.rollup;
    return { record: { id: newId("f"), tableId: table.id, key, label: cleanLabel(input?.label, key), type, options, position }, child: child?.child ?? null };
  }

  /** The audit row of a field added: what it is, with its formula, roll-up or lookup. */
  const auditOf = (actor, record) => {
    const formula = isCalculated(record) ? { formula: record.options.formula } : {};
    if (isRollup(record)) formula.rollup = record.options.rollup;
    if (isLookup(record)) formula.lookup = record.options;
    const addedField = { id: record.id, key: record.key, type: record.type, ...formula };
    return { actor, via: { kind: "schema" }, tableId: record.tableId, action: "schema", changes: { addedField } };
  };

  return async function addFields(actor, tableIdOrKey, inputs, options) {
    const homeId = homeIdOf(options);
    // An instance holding every table the home has, a table just made included (anyapi.js instanceFor).
    const api = await anyapi.instanceFor(homeId, await tablesOf(options));
    // The table by its key, as a refusal names it.
    let tableKey = String(tableIdOrKey);
    const added = await appFields.withTransaction(options, async (txOptions) => {
      const table = await tableOf(tableIdOrKey, txOptions);
      tableKey = table.key;
      if (table.obsoleteAt) {
        throw new RegistryError(409, `Table "${table.key}" is obsolete.`, { code: "apps_table_obsolete", params: { table: table.key } });
      }
      const live = await appFields.queryAll({ filters: { tableId: table.id, obsolete: false } }, txOptions);
      const taken = new Set(live.map((field) => field.key));
      const [{ last = null } = {}] = await appFields.aggregate({ measures: { last: { max: "position" } }, filters: { tableId: table.id } }, txOptions);
      // The table's fields as they are now, read once its row (and, for a unique field, the home first, D-130) is held: a
      // calculated field is checked against them and the fields added before it here, and a unique field's declaration is
      // scoped by the table's owner field, so two fields made unique at once are counted one after the other.
      let locked = null;
      const fieldsNow = async (unique) => (locked ??= await (unique ? lockedHeld : lockedTable)(table.id, txOptions)).fields;
      const made = [];
      const storage = {};
      for (const input of inputs) {
        const { record, child } = await fieldOf(table, input, Number(last ?? -1) + 1 + made.length, taken, txOptions);
        const before = made.map(({ record: earlier }) => toField(earlier));
        if (isCalculated(record)) checkFormulas(table, [...(await fieldsNow(false)), ...before, record], [record]);
        if (record.options.moves?.stamp) withStamps(record, [...(await fieldsNow(false)), ...before, record]);
        if (record.options.remind) withReminder(record, [...(await fieldsNow(false)), ...before, record]);
        if (isLookup(record)) record.options = await checkLookup(table, [...(await fieldsNow(false)), ...before], record, txOptions);
        const fields = record.options.unique ? [...(await fieldsNow(true)), ...before, toField(record)] : [];
        if (record.options.unique) roomForUnique(table.key, fields);
        // A calculated field, a lookup or a day roll-up has no slot: it is worked out whenever a record is read.
        if (!isCalculated(record) && !isLookup(record) && !isDayRollup(record)) storage[record.id] = fieldStorage(record, { fields });
        made.push({ record, child });
      }
      const records = made.map(({ record }) => record);
      await appFields.createMany(records, { ...txOptions, returning: "none" });
      await auditEvents.createMany(records.map((record) => auditOf(actor, record)), { ...txOptions, returning: "none" });
      if (Object.keys(storage).length) await api.resources[table.id].addKnexFields({ fields: storage });
      // A stored roll-up starts worked out for every record there is.
      const filled = made.filter(({ record, child }) => child && !isDayRollup(record));
      for (const { record, child } of filled) await fillRollup(api, [child], { id: table.id }, record, txOptions);
      return records.map(toField);
    }).catch((error) => {
      anyapi.drop(homeId);
      throw slotsFull(error, tableKey);
    });
    await parts.changed(options, { inPlace: true });
    return added;
  };
}

/**
 * A field's own checks (D-140) as given (`input` or its `options`), cleaned: `min` and `max` for a number, an amount,
 * a date, a duration or a time of day, in the field's own values, and a rating's `max`, how many stars it has (D-334);
 * `pattern` (and `patternMessage`) for a text or phone field, never one that could take long; `unique` for a text,
 * email, phone, web address or number field; `default` (D-334), a value of the field's type within its own checks, or a
 * formula reading only today(), now() and me, for any field but a link, a file or a picture; `remind` (D-334,
 * shared/reminders.js) for a date-and-time field. Refuses a check its type can't have, naming it.
 */
export function fieldChecks(type, input) {
  const given = (key) => input[key] ?? input.options?.[key];
  const fail = (problem) => {
    throw new RegistryError(400, `A ${type} field ${problem}`, { code: "apps_field_check_invalid", params: { type, problem } });
  };
  const out = {};
  for (const key of ["min", "max"]) {
    const value = given(key);
    if (value === undefined || value === null || value === "") continue;
    if (type === "rating" && key === "max") {
      out.max = ratingMax(value, fail);
      continue;
    }
    if (!LIMITED_TYPES.has(type)) fail(`can't have a ${key}: only number, money, date, duration and time fields do.`);
    try {
      out[key] = cleanValueOf({ type, label: key, options: {} }, value);
    } catch (error) {
      fail(error.message);
    }
  }
  if (out.min !== undefined && out.max !== undefined && out.min > out.max) fail("has its min above its max.");
  const pattern = given("pattern");
  if (pattern) {
    if (!PATTERN_TYPES.has(type)) fail("can't have a pattern: only text and phone fields do.");
    const problem = patternProblem(pattern);
    if (problem) fail(`pattern: ${problem}`);
    out.pattern = String(pattern);
    const message = String(given("patternMessage") ?? "").trim().slice(0, 120);
    if (message) out.patternMessage = message;
  }
  if (given("unique") === true && type !== "link") {
    if (!UNIQUE_TYPES.has(type)) fail("can't be unique: only text, email, phone, web address and number fields can.");
    out.unique = true;
  }
  const fallback = given("default");
  if (fallback !== undefined && fallback !== null && fallback !== "") out.default = defaultOfField(type, fallback, out, given("choices") && splitChoices(given("choices")).values, fail);
  // A reminder (D-334), its person field by the name given until the table's fields are known (withReminder).
  const remind = given("remind");
  if (remind !== undefined && remind !== null && remind !== false) {
    if (type !== "datetime") fail("can't have a reminder: only a date and time field does.");
    const cleaned = cleanRemind(remind);
    if (cleaned.problem) fail(cleaned.problem);
    out.remind = cleaned.remind;
  }
  return out;
}

/**
 * The live roll-ups of `tables` adding up a calculated amount of `child` (D-334), each with its table and the field it
 * adds up: a change of one of `child`'s formulas can change them, through calculated fields using others too.
 */
function calculatedRollups(tables, child) {
  const found = [];
  for (const parent of tables.filter((entry) => !entry.obsolete)) {
    for (const rollup of parent.fields.filter((entry) => !entry.obsolete && isRollup(entry) && entry.options.rollup.from === child.id)) {
      const measured = child.fields.find((entry) => entry.id === rollup.options.rollup.field);
      if (isCalculated(measured)) found.push({ parent, rollup, measured });
    }
  }
  return found;
}

/**
 * A choice field's looks as given to its checks (D-334), `{ "<choice>": { "tone"?, "colour"?, "icon"? } }`, each for one of
 * its choices, cleaned; none when every look is empty. Refused for any other field, a choice it hasn't, or a look the
 * platform can't draw, naming it.
 */
function choiceLooks(record, given) {
  const fail = (problem) => {
    throw new RegistryError(400, problem, { code: "apps_choice_look_invalid", params: { problem } });
  };
  if (record.type !== "choice") fail(`${record.key} isn't a choice field, so it has no choices to give a look.`);
  if (!given || typeof given !== "object" || Array.isArray(given)) fail('A choice field\'s looks are { "<choice>": { "tone", "colour", "icon" } }, by its choices\' words.');
  const have = record.options?.choices || [];
  const looks = {};
  for (const [value, look] of Object.entries(given)) {
    if (!have.includes(value)) fail(`"${value}" isn't one of ${record.key}'s choices: ${have.join(", ")}.`);
    const cleaned = Object.fromEntries(Object.entries(look || {}).filter(([, part]) => part !== undefined && part !== null));
    const problem = lookProblem(value, cleaned);
    if (problem) fail(problem);
    if (Object.keys(cleaned).length) looks[value] = cleaned;
  }
  return Object.keys(looks).length ? looks : null;
}

/**
 * A choice field's moves (D-334) as given, cleaned (shared/choiceMoves.js cleanMoves), their stamps still by the names
 * given until the table's fields are known (withStamps); undefined when it has none. Refused in words naming the field.
 */
function movesOf(key, type, given, choices) {
  if (given === undefined || given === null) return undefined;
  if (type !== "choice") throw movesRefused(key, "only a choice field has moves.");
  const { moves, problem } = cleanMoves(given, choices);
  if (problem) throw movesRefused(key, problem);
  return moves;
}

/**
 * The check of a table's calculated fields as they will be (D-78): `fields` holds every field the
 * table will have, the `checking` ones with their formulas by names. Each formula is stored by ids
 * in place, or the change is refused naming the field and what is wrong with its formula.
 */
function checkFormulas(table, fields, checking) {
  const byIds = fields.map((field) => {
    if (!checking.includes(field)) return field;
    return { ...field, options: { ...field.options, formula: tableFormulaToIds(field.options.formula, { ...table, fields }).formula } };
  });
  for (const field of checking) {
    const others = byIds.map((entry) => (entry.id === field.id ? field : entry));
    const result = checkCalculated({ ...table, fields: others }, field);
    if (result.error) {
      throw new RegistryError(400, `${field.key}: ${result.error}`, {
        code: "apps_calculated_formula_invalid",
        params: { field: field.key, problem: result.error }
      });
    }
    field.options = { ...field.options, formula: result.formula };
  }
}

/**
 * A home's tables and fields: made, changed and marked obsolete, never deleted (see above). Every
 * method takes the call's options last; the handles keep each read and write in that home.
 * @param {object} dependencies
 * @param {Record<string, import("@jskit-ai/resource-runtime/server/types").ResourceHandle>} dependencies.resources the apps
 *   feature's handles (appTables, appFields, auditEvents)
 * @param {import("./types.js").Anyapi} dependencies.anyapi
 * @param {import("@local/notices/server/types").Notices} dependencies.notices
 * @param {{ lock: Function }} dependencies.homes JSKIT's workspaces repository: a formula's change, which locks its table's
 *   row first, holds the home before it (holdHomeOf, D-130)
 */
export function createRegistry({ resources, anyapi, notices, homes }) {
  const { appTables, appFields, auditEvents } = resources;
  const holdHome = holdHomeOf(homes);
  const cached = new Map(); // home id → { tables: Promise<object[]>, at }
  // home id → the tables last read: a reload that finds them the same keeps these objects, so what's worked out from
  // them and kept by them (apps.js's derived definitions, calculated plans) is kept too.
  const last = new Map();
  const listening = new Map(); // home id → stops listening for its "apps-registry" notices

  /** Drops a home's cached tables: after a change here, or on another server's notice. */
  function forget(homeId) {
    cached.delete(String(homeId));
  }

  function listen(key) {
    if (listening.has(key)) return;
    // Another server's change: this one's own forgot its cache as it was made (changed), so hearing it again would only
    // make the next read load the tables twice.
    listening.set(key, notices.subscribe("apps-registry", key, (change) => change?.from !== anyapi.origin && forget(key)));
    if (listening.size <= MAX_HOMES) return;
    const [oldest, stop] = listening.entries().next().value;
    listening.delete(oldest);
    cached.delete(oldest);
    last.delete(oldest);
    stop();
  }

  /**
   * A home's tables with their fields, obsolete ones included, read once and kept (see above); frozen.
   * The read is shared by every caller in the home, so it runs in the caller's context but outside its
   * transaction, as a cached read must: no row policy narrows these tables.
   */
  function tablesOf(options) {
    const key = homeIdOf(options);
    const entry = cached.get(key);
    if (entry && Date.now() - entry.at < TRUST_MS) return entry.tables;
    listen(key);
    const kept = (loaded) => {
      const before = last.get(key);
      const tables = before && JSON.stringify(before) === JSON.stringify(loaded) ? before : frozen(loaded);
      last.set(key, tables);
      return tables;
    };
    const fresh = { tables: loadTables({ appTables, appFields }, { context: options.context }).then(kept), at: Date.now() };
    cached.set(key, fresh);
    fresh.tables.catch(() => cached.get(key) === fresh && cached.delete(key));
    return fresh.tables;
  }

  /**
   * Every change to tables or fields: the home's cached tables go, here and (by the notice, which names this server)
   * elsewhere. `inPlace` is a change this server's AnyAPI instance has already (a table declared, a field's slot added),
   * which it keeps.
   */
  async function changed(options, { inPlace = false } = {}) {
    const homeId = homeIdOf(options);
    forget(homeId);
    await notices.publish("apps-registry", homeId, { from: anyapi.origin, inPlace }).catch((error) => console.warn("Publishing a change notice failed; other servers catch up on their next read.", error));
  }

  /** A live table of the home by id or key, or null; a field's (`ofField`), else that field isn't found either. */
  async function liveTable(idOrKey, txOptions, { ofField = false } = {}) {
    const { records } = await appTables.query({ filters: { idOrKey: String(idOrKey), obsolete: false }, page: { size: 1 } }, txOptions);
    if (!records[0] && ofField) throw new RegistryError(404, "No such field.", { code: "apps_field_not_found" });
    return records[0] ?? null;
  }

  /**
   * @param {object} input
   * @param {object} txOptions
   * @param {(target: string) => Promise<object | null>} [findTable] a live table by id or key: by default read here, one
   *   read each; a table being made reads its links' targets together (createTable)
   */
  async function validateField(input, txOptions, findTable = (target) => liveTable(target, txOptions)) {
    const type = String(input.type || "");
    if (!FIELD_TYPES.includes(type)) {
      const types = FIELD_TYPES.join(", ");
      throw new RegistryError(400, `Field type "${type}" isn't one of: ${types}.`, {
        code: "apps_field_type_unknown",
        params: { type, types }
      });
    }
    // A sequence field (D-334) is numbered by the gate: its prefix, start and width, and nothing calculated or checked.
    if (type === "sequence") {
      if ((input.formula ?? input.options?.formula) || (input.rollup ?? input.options?.rollup)) {
        throw new RegistryError(400, "A sequence field is numbered by the app, so it can't be calculated or a roll-up.", { code: "apps_sequence_worked_out" });
      }
      return { type, options: sequenceOptions(input) };
    }
    const options = {};
    if (type === "lookup") {
      // A lookup (D-334): its link and the field it shows, by names here, are checked against the tables by checkLookup.
      if (input.required || input.options?.required) {
        throw new RegistryError(400, "A lookup can't be required: nobody fills it in.", { code: "apps_lookup_required" });
      }
      return { type, options: { link: String(input.link ?? input.options?.link ?? ""), field: String(input.field ?? input.options?.field ?? "") } };
    }
    const rollup = input.rollup ?? input.options?.rollup;
    if (rollup) {
      // A roll-up (D-140): its settings, by names here, are checked against the table it adds up by checkRollup.
      if (input.required) throw new RegistryError(400, "A roll-up can't be required: nobody fills it in.", { code: "apps_rollup_required" });
      if (input.formula ?? input.options?.formula) {
        throw new RegistryError(400, "A field is calculated or a roll-up, not both.", { code: "apps_rollup_formula" });
      }
      return { type, options: { rollup } };
    }
    const formula = input.formula ?? input.options?.formula;
    if (formula !== undefined && formula !== null && formula !== "") {
      // A calculated field (D-78): its formula, by names here, is checked against the table's other
      // fields by checkFormulas once they are all known.
      if (!CALCULATED_TYPES.includes(type)) {
        throw new RegistryError(400, `A ${type} field can't be calculated: a calculated field is ${CALCULATED_TYPES.join(", ")}.`, {
          code: "apps_calculated_type_invalid",
          params: { type, types: CALCULATED_TYPES.join(", ") }
        });
      }
      if (input.required) {
        throw new RegistryError(400, "A calculated field can't be required: nobody fills it in.", { code: "apps_calculated_required" });
      }
      return { type, options: { formula: String(formula) } };
    }
    // A record's file goes on once the record exists (D-130), so a new record could never have one.
    if (input.required && isFileField({ type })) throw fileRequired(type);
    if (input.required) options.required = true;
    if (multipleOf(type, input)) options.multiple = true;
    Object.assign(options, fieldChecks(type, input));
    // Choices are plain words, or { "value", "tone"?, "colour"?, "icon"? } (D-334): the field keeps the words as its
    // choices, as every reader of them always had them, and a choice field each look in `looks`, by its choice's words.
    const given = type === "tags" || type === "choice" ? splitChoices(input.choices || input.options?.choices || []) : { values: [], looks: {}, problem: null };
    const choices = given.values;
    const looked = Object.keys(given.looks).length > 0;
    if (type === "tags" && looked) {
      throw new RegistryError(400, "Only a choice field's choices have a tone, a colour or an icon: a tags field's are plain words.", { code: "apps_choice_look_invalid", params: { problem: "tags" } });
    }
    if (given.problem) throw new RegistryError(400, given.problem, { code: "apps_choice_look_invalid", params: { problem: given.problem } });
    // A tags field may name the tags it takes; without a list, any tag.
    if (type === "tags" && choices.length) options.choices = choices;
    if (type === "choice") {
      if (!choices.length) {
        throw new RegistryError(400, "A choice field needs at least one choice.", { code: "apps_choice_field_choices_missing" });
      }
      options.choices = choices;
      if (looked) options.looks = given.looks;
    }
    const moves = movesOf(String(input.key ?? ""), type, input.moves ?? input.options?.moves, choices);
    if (moves) options.moves = moves;
    if (type === "link") {
      const target = input.target || input.options?.target;
      // Read inside the change's transaction, so a table may link to itself as it is made.
      const table = target && (await findTable(String(target)));
      if (!table) {
        const given = target ?? "";
        throw new RegistryError(400, `A link field needs an existing table to point to (got "${given}").`, {
          code: "apps_link_field_target_missing",
          params: { target: given }
        });
      }
      options.target = table.id;
      // One record at most links to each target: the table is a one-to-one extension of the one it links to.
      if (input.unique === true || input.options?.unique === true) {
        if (options.multiple) throw multipleRefused("A link field that holds several can't be unique: a one-to-one link points to one record.");
        options.unique = true;
      }
    }
    return { type, options };
  }

  /**
   * A table with its fields as they are now, read in the transaction once it holds the table's row: two changes to
   * its calculated fields, on one server or several (D-15), are then checked one after the other, never both against
   * the fields before either, which would let a chain back to itself through.
   */
  async function lockedTable(tableId, txOptions) {
    const table = await appTables.lock(tableId, txOptions);
    return { ...table, fields: (await appFields.queryAll({ filters: { tableId }, sort: ["position", "createdAt"] }, txOptions)).map(toField) };
  }
  /** lockedTable, its home held first (D-130). */
  const lockedHeld = (tableId, txOptions) => holdHome(txOptions).then(() => lockedTable(tableId, txOptions));

  /**
   * A roll-up's settings by names (D-140), checked against the tables as they are, by ids to store: `from` a live
   * table, whose `link` field points to `table`, the measure, and for a sum, smallest or largest a stored number or
   * money `field` of the same type as the roll-up, or for a streak or today (a day roll-up, D-334) a date `field` and
   * the measure's type; `where` a filter over `from`'s fields the database can run. Answers the settings and the table it
   * adds up.
   */
  async function checkRollup(table, type, input, txOptions) {
    const fail = (problem) => {
      throw new RegistryError(400, `A roll-up ${problem}`, { code: "apps_rollup_invalid", params: { problem } });
    };
    const measure = String(input?.measure || "");
    const day = Object.hasOwn(DAY_MEASURES, measure);
    if (!day && !["number", "money"].includes(type)) fail("is a number or money field: it holds a count or a total.");
    if (!day && !ROLLUP_MEASURES.includes(measure)) fail(`measure is one of ${[...ROLLUP_MEASURES, ...Object.keys(DAY_MEASURES)].join(", ")}.`);
    const found = input.from && (await liveTable(input.from, txOptions));
    if (!found) fail(`adds up the records of an existing table ("from"), and there's no table "${input.from ?? ""}".`);
    const child = await lockedTable(found.id, txOptions);
    const live = (key) => child.fields.find((field) => !field.obsolete && field.key === String(key ?? ""));
    const link = live(input.link);
    if (link?.type !== "link" || link.options?.target !== table.id) {
      fail(`follows a link field of ${child.key} that points to ${table.key} ("link"), and ${child.key} has no such field "${input.link ?? ""}".`);
    }
    if (isMultiple(link)) fail(`follows a link field of ${child.key} that holds one record ("link"), and ${link.key} holds several.`);
    // A stored total is everyone's: it can't add up records that are each person's own onto a table everyone shares (D-145).
    // A day roll-up is worked out for each reader from the records they reach, so it can.
    if (!day && isPersonal(child) && !isPersonal(await lockedTable(table.id, txOptions))) {
      throw new RegistryError(400, `A roll-up can't add up ${child.label} onto ${table.label}: its records are each person's own, and a stored total is everyone's. Show each person's total with a totals query instead.`, {
        code: "apps_rollup_personal",
        params: { from: child.label, to: table.label }
      });
    }
    const measured = measure === "count" ? null : live(input.field);
    if (measure === "count" && type !== "number") fail("that counts is a number field.");
    const dayProblem = day ? dayRollupProblem(type, measure, measured, { childKey: child.key, given: input.field }) : null;
    if (dayProblem) fail(dayProblem);
    if (measure !== "count" && !day) {
      if (!["number", "money"].includes(measured?.type)) {
        fail(`${measure} needs a stored number or money field of ${child.key} ("field"), and "${input.field ?? ""}" isn't one.`);
      }
      // A calculated amount is added up in the database's grouped read (rollups.js, D-334), so only one it works out.
      if (isCalculated(measured) && !amountInDatabase(child, measured)) {
        fail(`can add up ${measured.key} only when its formula is arithmetic (+ - * /) over ${child.key}'s number fields, which the database works out, and it isn't: add up a stored field instead.`);
      }
      if (measured.type !== type) fail(`of a ${measured.type} field is a ${measured.type} field too.`);
      if (isRollup(measured) && measured.options.rollup.from === table.id) fail(`can't add up ${measured.key}: it adds up this table's records.`);
      if (isDayRollup(measured)) fail(`can't add up ${measured.key}: it is worked out for today as records are read.`);
    }
    let where = null;
    if (input.where) {
      const converted = tableFormulaToIds(String(input.where), child);
      if (converted.errors.length) fail(`filter: ${converted.errors[0]}`);
      try {
        rollupWhere(child, converted.formula);
      } catch (error) {
        fail(`filter runs in the database, on ${child.key}'s stored fields: ${error.message}.`);
      }
      where = converted.formula;
    }
    const rollup = { from: child.id, link: link.id, measure, ...(measured ? { field: measured.id } : {}), ...(where ? { where } : {}) };
    return { rollup, child };
  }

  /**
   * A change's audit row, which names the home. A change of a field's or a table's row writes it before it changes the
   * row, so it takes the home before the row, in the order the home's delete takes them (D-130): a change that held its
   * row while it waited to name the home deadlocked with a delete of the home, which held the home and waited for the row.
   * Stopped at its audit row, it holds nothing yet: the delete goes through and the change finds the home gone.
   */
  function audit(actor, tableId, changes, txOptions) {
    return auditEvents.create({ actor, via: { kind: "schema" }, tableId, action: "schema", changes }, { ...txOptions, returning: "none" });
  }

  /**
   * Registry rows are written in our transaction; AnyAPI allocates slots in its own. If AnyAPI
   * fails, ours rolls back; an AnyAPI slot whose registry row failed later is unused and harmless.
   * The table and its fields are two writes however many fields it has.
   */
  async function createTable(actor, input, options) {
    const key = cleanKey(input?.key, "Table name");
    const label = cleanLabel(input?.label, key);
    const homeId = homeIdOf(options);
    const api = await anyapi.instanceFor(homeId);
    const table = await appTables.withTransaction(options, async (txOptions) => {
      // The live tables it could clash with or link to, read once however many of its fields link: its key and each
      // link's target, by id or key (each value names at most one table by id and one by key, so the read is bounded).
      const targets = (input?.fields || []).map((field) => field?.target || field?.options?.target).filter(Boolean);
      const around = await appTables.queryAll(
        { filters: { idsOrKeys: [...new Set([key, ...targets.map(String)])], obsolete: false } },
        txOptions
      );
      const findTable = async (target) =>
        around.find((entry) => String(entry.id) === target) ?? around.find((entry) => entry.key === target) ?? null;
      if (await findTable(key)) throw keyTaken(key);
      const id = newId("t");
      const fields = [];
      const seen = new Set();
      for (const [position, fieldInput] of (input?.fields || []).entries()) {
        const fieldKey = cleanKey(fieldInput.key, "Field name");
        if (seen.has(fieldKey)) {
          throw new RegistryError(400, `Field "${fieldKey}" appears twice.`, {
            code: "apps_field_key_repeated",
            params: { key: fieldKey }
          });
        }
        seen.add(fieldKey);
        const { type, options: fieldOptions } = await validateField(fieldInput, txOptions, findTable);
        if (fieldOptions.rollup) {
          throw new RegistryError(400, `${fieldKey}: add a roll-up once the table it adds up links to this one, with a field of its own.`, {
            code: "apps_rollup_new_table",
            params: { field: fieldKey }
          });
        }
        if (type === "lookup") {
          throw new RegistryError(400, `${fieldKey}: add a lookup once its table has the link it looks through.`, {
            code: "apps_lookup_new_table",
            params: { field: fieldKey }
          });
        }
        fields.push({ id: newId("f"), tableId: id, key: fieldKey, label: cleanLabel(fieldInput.label, fieldKey), type, options: fieldOptions, position });
      }
      // Each person's own (D-145): its owner field, which only the data gate sets.
      if (input?.personal === true) {
        if (seen.has(OWNER_KEY)) {
          throw new RegistryError(400, `"${OWNER_KEY}" is the field a personal table keeps whose each record is: name yours otherwise.`, {
            code: "apps_personal_owner_key",
            params: { key: OWNER_KEY }
          });
        }
        fields.push({ id: newId("f"), tableId: id, key: OWNER_KEY, label: "Whose", type: "person", options: { owner: true }, position: fields.length });
      }
      // A repeating table (D-334): its repeat by ids, and its Previous field.
      const repeat = input?.repeat ? repeatOf({ id, key }, fields, input.repeat) : null;
      checkFormulas({ id, key }, fields, fields.filter(isCalculated));
      for (const field of fields) withReminder(withStamps(field, fields), fields);
      roomForUnique(key, fields);
      const tableOptions = createdOptions({ id, key, fields }, input, repeat); // its own options (D-334)
      // The title is looked for in the database (link pickers, imports), so it is a stored field.
      const titleField = fields.find((field) => field.type === "text" && !isCalculated(field));
      const row = { id, key, label, titleFieldId: titleField?.id ?? null, options: tableOptions };
      await appTables.create(row, { ...txOptions, returning: "none" });
      if (fields.length) await appFields.createMany(fields, { ...txOptions, returning: "none" });
      const made = fields.map(toField);
      await audit(actor, id, {
        createdTable: { key, label },
        fields: made.map(({ id: fieldId, key: fieldKey, type }) => ({ id: fieldId, key: fieldKey, type }))
      }, txOptions);
      await anyapi.declare(api, { id, fields: made });
      return { ...row, access: null, ...(repeat ? { repeat } : {}), options: tableOptions ?? {}, obsolete: false, fields: made };
    }).catch((error) => {
      anyapi.drop(homeId);
      // Another call made a table of this key after it was looked for: the same refusal as one found, never the database's.
      if (findDuplicateEntryError(error)?.constraint === "ux_app_tables_key") throw keyTaken(key);
      throw slotsFull(error, key);
    });
    await changed(options, { inPlace: true });
    return table;
  }

  /** A table of the home by id (obsolete too) or by its live key. */
  async function tableOf(tableIdOrKey, txOptions) {
    const { records } = await appTables.query({ filters: { idOrLiveKey: String(tableIdOrKey) }, page: { size: 1 } }, txOptions);
    if (!records[0]) {
      throw new RegistryError(404, `No table "${tableIdOrKey}".`, { code: "apps_table_not_found", params: { table: tableIdOrKey } });
    }
    return records[0];
  }

  /** A live field of a table by key, or null. */
  async function liveField(tableId, key, txOptions) {
    const { records } = await appFields.query({ filters: { tableId, key, obsolete: false }, page: { size: 1 } }, txOptions);
    return records[0] ?? null;
  }

  /** Fields added to a table together (createFieldAdding), and one alone; a lookup among them checked here (D-334). */
  const checkLookup = (...args) => checkLookupIn({ appTables, appFields }, ...args);
  const fieldParts = { anyapi, appFields, auditEvents, tablesOf, tableOf, validateField, checkRollup, checkFormulas, lockedTable };
  const addFields = createFieldAdding({ ...fieldParts, lockedHeld, checkLookup, changed });
  const addField = async (actor, tableIdOrKey, input, options) => (await addFields(actor, tableIdOrKey, [input], options))[0];

  /** Renaming touches only the registry: apps and records use the field's id. */
  async function renameField(actor, fieldId, input, options) {
    const field = await appFields.withTransaction(options, async (txOptions) => {
      const record = await appFields.get(String(fieldId), {}, { ...txOptions, missing: "skip" });
      if (!record) throw new RegistryError(404, "No such field.", { code: "apps_field_not_found" });
      const table = await liveTable(record.tableId, txOptions, { ofField: true });
      const changes = {};
      if (input?.key !== undefined) {
        const key = cleanKey(input.key, "Field name");
        if (key !== record.key) keepLayerField(record, table);
        if (key !== record.key && (await liveField(record.tableId, key, txOptions))) {
          throw new RegistryError(409, `That table already has a field "${key}".`, { code: "apps_field_rename_taken", params: { key } });
        }
        changes.key = key;
      }
      if (input?.label !== undefined) changes.label = cleanLabel(input.label, record.label);
      if (!Object.keys(changes).length) return toField(record);
      // Its audit row, which names the home, before the field's row is changed (see audit).
      await audit(actor, record.tableId, {
        renamedField: { id: record.id, from: { key: record.key, label: record.label }, to: changes }
      }, txOptions);
      await appFields.patch(record.id, changes, { ...txOptions, returning: "none" });
      return toField({ ...record, ...changes });
    });
    await changed(options);
    return field;
  }

  /**
   * A calculated field's new formula, by names (D-78): checked against the table's fields as they
   * are, stored by ids. Records keep nothing of it, so the next read shows the new values. The roll-ups adding up its
   * table's calculated amounts (D-334) are stored, so they're worked out again in the same transaction, and the formula
   * is refused while one of them would be an amount the database can't work out.
   */
  async function changeFormula(actor, fieldId, formula, options) {
    const tables = await tablesOf(options);
    const api = await anyapi.instanceFor(homeIdOf(options), tables);
    const field = await appFields.withTransaction(options, async (txOptions) => {
      // The formula's check locks the table's row: the home first (D-130).
      await holdHome(txOptions);
      const record = await appFields.get(String(fieldId), {}, { ...txOptions, missing: "skip" });
      if (!record) throw new RegistryError(404, "No such field.", { code: "apps_field_not_found" });
      if (!isCalculated(record) || record.obsoleteAt) {
        throw new RegistryError(409, `${record.key} isn't a calculated field: its values are typed in, not worked out.`, {
          code: "apps_field_not_calculated",
          params: { field: record.key }
        });
      }
      const table = await lockedTable(record.tableId, txOptions);
      const changing = { ...toField(record), options: { ...record.options, formula: String(formula ?? "") } };
      const fields = table.fields.map((entry) => (entry.id === changing.id ? changing : entry));
      checkFormulas(table, fields, [changing]);
      if (changing.options.formula === record.options.formula) return toField(record);
      const child = { ...table, fields };
      const following = calculatedRollups(tables, child);
      for (const { parent, rollup, measured } of following) {
        if (amountInDatabase(child, measured)) continue;
        throw new RegistryError(409, `${rollup.label} on ${parent.key} adds up ${measured.key}, so its formula stays arithmetic (+ - * /) over ${table.key}'s number fields, which the database works out.`, {
          code: "apps_rollup_formula",
          params: { rollup: rollup.label, table: parent.key, field: measured.key }
        });
      }
      await appFields.patch(record.id, { options: changing.options }, { ...txOptions, returning: "none" });
      await audit(actor, record.tableId, {
        changedFormula: { id: record.id, key: record.key, from: record.options.formula, to: changing.options.formula }
      }, txOptions);
      for (const { parent, rollup } of following) await fillRollup(api, [child], parent, rollup, txOptions);
      return changing;
    });
    await changed(options);
    return field;
  }

  /**
   * A field's checks changed (D-140): `required`, `min`, `max`, `pattern` (with `patternMessage`), `unique`, its
   * `default` and a date-and-time field's `remind` (D-334), each as given (left out: as it is; null or false: none, but
   * a yes/no field's default of false). Refused for a calculated field or a roll-up (nobody types them), and `unique`
   * while two live records already share a value, naming it. The rest hold from each record's next save.
   * Unique is the database's (amended 2026-12-17, declareUnique). A choice field's `looks` (D-334), each choice's tone,
   * colour and icon by its words, replace the ones it had (null: none), and its `moves` as given.
   */
  async function changeChecks(actor, fieldId, input, options) {
    const tables = await tablesOf(options);
    const api = await anyapi.instanceFor(homeIdOf(options), tables);
    const field = await appFields.withTransaction(options, async (txOptions) => {
      const record = await appFields.get(String(fieldId), {}, { ...txOptions, missing: "skip" });
      if (!record || record.obsoleteAt) throw new RegistryError(404, "No such field.", { code: "apps_field_not_found" });
      if (isCalculated(record) || isRollup(record) || isSequence(record) || isLookup(record)) {
        throw new RegistryError(409, `${record.key} is worked out, not typed in, so it has no checks.`, { code: "apps_field_checks_worked_out", params: { field: record.key } });
      }
      const keys = ["required", "min", "max", "pattern", "patternMessage", "default", "remind"];
      if (record.type !== "link") keys.push("unique");
      if (record.type === "choice") keys.push("moves");
      const asked = { ...record.options };
      for (const key of keys.filter((each) => input?.[each] !== undefined)) {
        if (input[key] === null || (input[key] === false && key !== "default")) delete asked[key];
        else asked[key] = input[key];
      }
      if (asked.required && isFileField(record)) throw fileRequired(record.type);
      const replaced = input?.looks === undefined ? keys : [...keys, "looks"];
      const kept = Object.fromEntries(Object.entries(record.options).filter(([key]) => !replaced.includes(key)));
      const looks = input?.looks === undefined || input.looks === null ? null : choiceLooks(record, input.looks);
      const moves = movesOf(record.key, record.type, asked.moves, record.options.choices || []);
      const siblings = tables.find((table) => table.id === record.tableId)?.fields || [];
      const stamped = moves ? { moves: withStamps({ ...record, options: { moves } }, siblings).options.moves } : {};
      const required = asked.required ? { required: true } : {};
      const next = { ...kept, ...required, ...fieldChecks(record.type, asked), ...(looks ? { looks } : {}), ...stamped };
      withReminder({ key: record.key, options: next }, siblings);
      if (JSON.stringify(next) === JSON.stringify(record.options)) return toField(record);
      const liveRow = await liveTable(record.tableId, txOptions, { ofField: true });
      keepLayerField(record, liveRow, "takes no checks of its own");
      // The table's fields as they are and will be, its row held (the home first, D-130): no server's cached tables decide
      // another field's declaration, and two changes to the table's unique fields go one at a time.
      const uniqueChanged = Boolean(next.unique) !== Boolean(record.options.unique);
      const changing = uniqueChanged ? withOptions(await lockedHeld(record.tableId, txOptions), record.id, next) : null;
      if (changing) roomForUnique(liveRow.key, changing.fields);
      await audit(actor, record.tableId, { changedChecks: { id: record.id, key: record.key, from: record.options, to: next } }, txOptions);
      await appFields.patch(record.id, { options: next }, { ...txOptions, returning: "none" });
      if (changing) await declareUnique(anyapi, api, changing, record, txOptions);
      return toField({ ...record, options: next });
    });
    await changed(options);
    return field;
  }

  /**
   * Choices added to a choice or tags field, in their order after the ones it has; none taken away, so no record's value
   * stops being one. The shared tables' catalog adds a new choice of its own so (a layer's new provider). Audited.
   */
  async function addChoices(actor, fieldId, choices, options) {
    const field = await appFields.withTransaction(options, async (txOptions) => {
      const record = await appFields.get(String(fieldId), {}, { ...txOptions, missing: "skip" });
      if (!record || record.obsoleteAt) throw new RegistryError(404, "No such field.", { code: "apps_field_not_found" });
      if (!["choice", "tags"].includes(record.type)) {
        throw new RegistryError(409, `${record.key} isn't a choice field.`, { code: "apps_field_not_choice", params: { field: record.key } });
      }
      const have = record.options?.choices || [];
      // A tags field without a list of its own takes any tag already: a list now would take the others away.
      if (record.type === "tags" && !have.length) return toField(record);
      const asked = [...new Set((choices || []).map(choiceValue).filter(Boolean))];
      const added = asked.filter((choice) => !have.includes(choice));
      if (!added.length) return toField(record);
      const next = { ...record.options, choices: [...have, ...added] };
      await audit(actor, record.tableId, { addedChoices: { id: record.id, key: record.key, added } }, txOptions);
      await appFields.patch(record.id, { options: next }, { ...txOptions, returning: "none" });
      return toField({ ...record, options: next });
    });
    await changed(options);
    return field;
  }

  /**
   * Who may read and who may change a table's records (D-138), as an owner or admin chooses: `read` and `change` each
   * everyone, managers (owners and admins) or people (named, `people`: members' ids, owners and admins too); changing
   * needs no less than reading. Audited.
   */
  async function chooseAccess(actor, tableIdOrKey, input, options) {
    const read = String(input?.read || "everyone");
    const change = String(input?.change || "everyone");
    if (!ACCESS_LEVELS.includes(read) || !ACCESS_LEVELS.includes(change)) {
      throw new RegistryError(400, `Who may read or change a table is one of: ${ACCESS_LEVELS.join(", ")}.`, { code: "apps_table_access_invalid" });
    }
    const people = [...new Set((input?.people || []).map(String))].slice(0, 100);
    if (!changeWithinRead(read, change)) {
      throw new RegistryError(400, "Whoever may change a table's records must be able to read them: choose no more people to change than to read.", {
        code: "apps_table_access_wider_change"
      });
    }
    if ((read === "people" || change === "people") && !people.length) {
      throw new RegistryError(400, "Name the people who may see or change it.", { code: "apps_table_access_people_missing" });
    }
    const named = read === "people" || change === "people" ? people : [];
    const access = read === "everyone" && change === "everyone" ? null : { read, change, people: named };
    const table = await appTables.withTransaction(options, async (txOptions) => {
      const row = await tableOf(tableIdOrKey, txOptions);
      await audit(actor, row.id, { changedAccess: { key: row.key, label: row.label, access: access ?? { read: "everyone", change: "everyone" } } }, txOptions);
      await appTables.patch(row.id, { access }, { ...txOptions, returning: "none" });
      return { id: row.id, key: row.key, access };
    });
    await changed(options);
    return table;
  }

  /**
   * A table's Whose field (a person, "whose") made its owner field, so the table is each person's own (D-145; the review's
   * Q20): only for a template's upgrade that has given every record its person first, in the same transaction
   * (dataUpgrades.js own), whose caller drops the cached tables once that commits. Audited; one already the owner stays.
   */
  async function makeOwner(actor, tableId, fieldId, txOptions) {
    const record = await appFields.get(String(fieldId), {}, { ...txOptions, missing: "skip" });
    if (!record || record.obsoleteAt || record.tableId !== tableId || record.key !== OWNER_KEY || record.type !== "person") {
      throw new RegistryError(404, "No such field.", { code: "apps_field_not_found" });
    }
    if (record.options?.owner === true) return toField(record);
    const options = { ...record.options, owner: true };
    const table = await tableOf(tableId, txOptions);
    await appFields.patch(record.id, { options, label: "Whose" }, { ...txOptions, returning: "none" });
    await audit(actor, record.tableId, { madePersonal: { id: record.id, key: record.key, table: table.label } }, txOptions);
    return toField({ ...record, options, label: "Whose" });
  }

  const makeOptional = (actor, tableId, fieldId, txOptions) => relaxRequired({ appFields, audit }, actor, tableId, fieldId, txOptions);
  /** A table's checks across its fields (D-334) replaced, by names (replaceTableChecks), its home held first (D-130). */
  async function changeTableChecks(actor, tableIdOrKey, checks, options) {
    const parts = { appTables, tableOf, lockedTable: lockedHeld, audit };
    const replaced = (txOptions) => replaceTableChecks(parts, actor, tableIdOrKey, checks, txOptions);
    const table = await appTables.withTransaction(options, replaced);
    await changed(options);
    return table;
  }
  const changeUniqueTogether = (...args) => changeTogether({ appTables, anyapi, tablesOf, tableOf, lockedHeld, audit, changed }, ...args);
  const changeNoOverlap = noOverlapChanger({ appTables, tableOf, lockedHeld, audit, changed }); // D-334
  const changeRepeat = repeatChanger({ appTables, tableOf, lockedHeld, audit, changed, addFields }); // D-334

  return Object.freeze({
    loadTables: tablesOf,
    chooseAccess,
    makeOwner,
    makeOptional,
    changeTableChecks,
    changeUniqueTogether,
    changeNoOverlap,
    changeRepeat,
    changed,
    createTable,
    addField,
    addFields,
    renameField,
    changeFormula,
    changeChecks,
    addChoices
  });
}
