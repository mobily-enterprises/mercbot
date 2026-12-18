import { randomBytes } from "node:crypto";
import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { passedOn } from "@jskit-ai/resource-runtime/server";
import { CALCULATED_TYPES, ROLLUP_MEASURES, checkCalculated, isCalculated, isRollup } from "../shared/calculated.js";
import { tableFormulaToIds } from "../shared/definitions.js";
import { isFileField } from "../shared/formulas.js";
import { STORAGE_TYPES, fieldStorage, uniqueViolationOf } from "./anyapi.js";
import { homeIdOf } from "./callOptions.js";
import { fillRollup, rollupWhere } from "./rollups.js";
import { ACCESS_LEVELS, OWNER_KEY, isPersonal, ownerFieldOf } from "../shared/tableAccess.js";
import { CASELESS_TYPES, LIMITED_TYPES, PATTERN_TYPES, UNIQUE_TYPES, patternProblem } from "../shared/fieldChecks.js";
import { cleanValueOf } from "./validate.js";
import { INDEXED_SLOTS, SLOTS } from "./schema.js";
import { loadTables, toField } from "./tables.js";
import { LAYER_LINKS, layerTableOf } from "./tableCatalog.js";

// Tables and fields of a home (D-35). Ids are permanent; keys (what the Builder writes) and labels
// (what people see) can change. Nothing is deleted: tables and fields are marked obsolete.

/** The field types a table has, in the order the Builder is told them. */
export const FIELD_TYPES = Object.keys(STORAGE_TYPES);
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
  string: "text, email, phone, choice, person, web address or long text",
  number: "number or money",
  boolean: "yes/no",
  date: "date or date and time",
  json: "tags, file or picture"
};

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

const fileRequired = (type) =>
  new RegistryError(400, `A ${type === "image" ? "picture" : "file"} field can't be required: its file goes on once the record exists.`, {
    code: "apps_file_required"
  });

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
 * @param {(table: object, fields: object[], checking: object[]) => void} parts.checkFormulas
 * @param {(tableId: string, txOptions: object) => Promise<object>} parts.lockedTable a table with its fields, its row held
 * @param {(tableId: string, txOptions: object) => Promise<object>} parts.lockedHeld lockedTable, its home held first
 * @param {(options: object, how?: { inPlace?: boolean }) => Promise<void>} parts.changed
 */
function createFieldAdding(parts) {
  const { anyapi, appFields, auditEvents, tablesOf, tableOf, validateField, checkRollup, checkFormulas, lockedTable, lockedHeld } = parts;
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

  /** The audit row of a field added: what it is, with its formula or roll-up. */
  const auditOf = (actor, record) => {
    const formula = isCalculated(record) ? { formula: record.options.formula } : {};
    if (isRollup(record)) formula.rollup = record.options.rollup;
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
        const fields = record.options.unique ? [...(await fieldsNow(true)), ...before, toField(record)] : [];
        if (record.options.unique) roomForUnique(table.key, fields);
        // A calculated field has no slot: it is worked out whenever a record is read.
        if (!isCalculated(record)) storage[record.id] = fieldStorage(record, { fields });
        made.push({ record, child });
      }
      const records = made.map(({ record }) => record);
      await appFields.createMany(records, { ...txOptions, returning: "none" });
      await auditEvents.createMany(records.map((record) => auditOf(actor, record)), { ...txOptions, returning: "none" });
      if (Object.keys(storage).length) await api.resources[table.id].addKnexFields({ fields: storage });
      // A roll-up starts worked out for every record there is.
      for (const { record, child } of made) if (child) await fillRollup(api, [child], { id: table.id }, record, txOptions);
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

  async function validateField(input, txOptions) {
    const type = String(input.type || "");
    if (!FIELD_TYPES.includes(type)) {
      const types = FIELD_TYPES.join(", ");
      throw new RegistryError(400, `Field type "${type}" isn't one of: ${types}.`, {
        code: "apps_field_type_unknown",
        params: { type, types }
      });
    }
    const options = {};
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
    Object.assign(options, fieldChecks(type, input));
    const choices = type === "tags" || type === "choice"
      ? [...new Set((input.choices || input.options?.choices || []).map((choice) => String(choice).trim()).filter(Boolean))]
      : [];
    // A tags field may name the tags it takes; without a list, any tag.
    if (type === "tags" && choices.length) options.choices = choices;
    if (type === "choice") {
      if (!choices.length) {
        throw new RegistryError(400, "A choice field needs at least one choice.", { code: "apps_choice_field_choices_missing" });
      }
      options.choices = choices;
    }
    if (type === "link") {
      const target = input.target || input.options?.target;
      // Read inside the change's transaction, so a table may link to itself as it is made.
      const table = target && (await liveTable(target, txOptions));
      if (!table) {
        const given = target ?? "";
        throw new RegistryError(400, `A link field needs an existing table to point to (got "${given}").`, {
          code: "apps_link_field_target_missing",
          params: { target: given }
        });
      }
      options.target = table.id;
      // One record at most links to each target: the table is a one-to-one extension of the one it links to.
      if (input.unique === true || input.options?.unique === true) options.unique = true;
    }
    return { type, options };
  }

  /**
   * A field's own checks (D-140) as given (`input` or its `options`), cleaned: `min` and `max` for a number, an amount
   * or a date, in the field's own values; `pattern` (and `patternMessage`) for a text or phone field, never one that
   * could take long; `unique` for a text, email, phone, web address or number field. Refuses a check its type can't
   * have, naming it.
   */
  function fieldChecks(type, input) {
    const given = (key) => input[key] ?? input.options?.[key];
    const fail = (problem) => {
      throw new RegistryError(400, `A ${type} field ${problem}`, { code: "apps_field_check_invalid", params: { type, problem } });
    };
    const out = {};
    for (const key of ["min", "max"]) {
      const value = given(key);
      if (value === undefined || value === null || value === "") continue;
      if (!LIMITED_TYPES.has(type)) fail(`can't have a ${key}: only number, money and date fields do.`);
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
    return out;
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
   * A roll-up's settings by names (D-140), checked against the tables as they are, by ids to store: `from` a live
   * table, whose `link` field points to `table`, the measure, and for a sum, smallest or largest a stored number or
   * money `field` of the same type as the roll-up; `where` a filter over `from`'s fields the database can run. Answers
   * the settings and the table it adds up.
   */
  async function checkRollup(table, type, input, txOptions) {
    const fail = (problem) => {
      throw new RegistryError(400, `A roll-up ${problem}`, { code: "apps_rollup_invalid", params: { problem } });
    };
    if (!["number", "money"].includes(type)) fail("is a number or money field: it holds a count or a total.");
    const measure = String(input?.measure || "");
    if (!ROLLUP_MEASURES.includes(measure)) fail(`measure is one of ${ROLLUP_MEASURES.join(", ")}.`);
    const found = input.from && (await liveTable(input.from, txOptions));
    if (!found) fail(`adds up the records of an existing table ("from"), and there's no table "${input.from ?? ""}".`);
    const child = await lockedTable(found.id, txOptions);
    const live = (key) => child.fields.find((field) => !field.obsolete && field.key === String(key ?? ""));
    const link = live(input.link);
    if (link?.type !== "link" || link.options?.target !== table.id) {
      fail(`follows a link field of ${child.key} that points to ${table.key} ("link"), and ${child.key} has no such field "${input.link ?? ""}".`);
    }
    // A stored total is everyone's: it can't add up records that are each person's own onto a table everyone shares (D-145).
    if (isPersonal(child) && !isPersonal(await lockedTable(table.id, txOptions))) {
      throw new RegistryError(400, `A roll-up can't add up ${child.label} onto ${table.label}: its records are each person's own, and a stored total is everyone's. Show each person's total with a totals query instead.`, {
        code: "apps_rollup_personal",
        params: { from: child.label, to: table.label }
      });
    }
    const measured = measure === "count" ? null : live(input.field);
    if (measure === "count" && type !== "number") fail("that counts is a number field.");
    if (measure !== "count") {
      if (!["number", "money"].includes(measured?.type) || isCalculated(measured)) {
        fail(`${measure} needs a stored number or money field of ${child.key} ("field"), and "${input.field ?? ""}" isn't one.`);
      }
      if (measured.type !== type) fail(`of a ${measured.type} field is a ${measured.type} field too.`);
      if (isRollup(measured) && measured.options.rollup.from === table.id) fail(`can't add up ${measured.key}: it adds up this table's records.`);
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
      if (await liveTable(key, txOptions)) {
        throw new RegistryError(409, `There is already a table called "${key}".`, { code: "apps_table_key_taken", params: { key } });
      }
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
        const { type, options: fieldOptions } = await validateField(fieldInput, txOptions);
        if (fieldOptions.rollup) {
          throw new RegistryError(400, `${fieldKey}: add a roll-up once the table it adds up links to this one, with a field of its own.`, {
            code: "apps_rollup_new_table",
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
      checkFormulas({ id, key }, fields, fields.filter(isCalculated));
      roomForUnique(key, fields);
      // The title is looked for in the database (link pickers, imports), so it is a stored field.
      const titleField = fields.find((field) => field.type === "text" && !isCalculated(field));
      await appTables.create({ id, key, label, titleFieldId: titleField?.id ?? null }, { ...txOptions, returning: "none" });
      if (fields.length) await appFields.createMany(fields, { ...txOptions, returning: "none" });
      const made = fields.map(toField);
      await audit(actor, id, {
        createdTable: { key, label },
        fields: made.map(({ id: fieldId, key: fieldKey, type }) => ({ id: fieldId, key: fieldKey, type }))
      }, txOptions);
      await anyapi.declare(api, { id, fields: made });
      return { id, key, label, titleFieldId: titleField?.id ?? null, obsolete: false, fields: made };
    }).catch((error) => {
      anyapi.drop(homeId);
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

  /** Fields added to a table together (createFieldAdding), and one alone. */
  const addFields = createFieldAdding({
    anyapi, appFields, auditEvents, tablesOf, tableOf, validateField, checkRollup, checkFormulas, lockedTable, lockedHeld, changed
  });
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
   * are, stored by ids. Records keep nothing of it, so the next read shows the new values.
   */
  async function changeFormula(actor, fieldId, formula, options) {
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
      checkFormulas(table, table.fields.map((entry) => (entry.id === changing.id ? changing : entry)), [changing]);
      if (changing.options.formula === record.options.formula) return toField(record);
      await appFields.patch(record.id, { options: changing.options }, { ...txOptions, returning: "none" });
      await audit(actor, record.tableId, {
        changedFormula: { id: record.id, key: record.key, from: record.options.formula, to: changing.options.formula }
      }, txOptions);
      return changing;
    });
    await changed(options);
    return field;
  }

  /**
   * A field's checks changed (D-140): `required`, `min`, `max`, `pattern` (with `patternMessage`) and `unique`, each as
   * given (left out: as it is; null or false: none). Refused for a calculated field or a roll-up (nobody types them),
   * and `unique` while two live records already share a value, naming it. The rest hold from each record's next save.
   * Unique is the database's (amended 2026-12-17, declareUnique).
   */
  async function changeChecks(actor, fieldId, input, options) {
    const tables = await tablesOf(options);
    const api = await anyapi.instanceFor(homeIdOf(options), tables);
    const field = await appFields.withTransaction(options, async (txOptions) => {
      const record = await appFields.get(String(fieldId), {}, { ...txOptions, missing: "skip" });
      if (!record || record.obsoleteAt) throw new RegistryError(404, "No such field.", { code: "apps_field_not_found" });
      if (isCalculated(record) || isRollup(record)) {
        throw new RegistryError(409, `${record.key} is worked out, not typed in, so it has no checks.`, { code: "apps_field_checks_worked_out", params: { field: record.key } });
      }
      const keys = ["required", "min", "max", "pattern", "patternMessage", ...(record.type === "link" ? [] : ["unique"])];
      const asked = { ...record.options };
      for (const key of keys.filter((each) => input?.[each] !== undefined)) {
        if (input[key] === null || input[key] === false) delete asked[key];
        else asked[key] = input[key];
      }
      if (asked.required && isFileField(record)) throw fileRequired(record.type);
      const kept = Object.fromEntries(Object.entries(record.options).filter(([key]) => !keys.includes(key)));
      const next = { ...kept, ...(asked.required ? { required: true } : {}), ...fieldChecks(record.type, asked) };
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
      const asked = [...new Set((choices || []).map((choice) => String(choice).trim()).filter(Boolean))];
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
    // Narrowest last: whoever may change must be among those who may read.
    const rank = { everyone: 0, people: 1, managers: 2 };
    if (rank[change] < rank[read]) {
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

  return Object.freeze({
    loadTables: tablesOf,
    chooseAccess,
    makeOwner,
    makeOptional,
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
