import { readdirSync, readFileSync } from "node:fs";
import { STORAGE_TYPES } from "./anyapi.js";
import { RegistryError } from "./registry.js";
import { decorations } from "./fieldDecorations.js";
import { choiceValue, lookProblem, splitChoices } from "../shared/choiceLooks.js";
import { cleanMoves, stampsByIds } from "../shared/choiceMoves.js";

// The shared tables every home builds on (D-130): one JSON file per table next to the package, with its fields (as a
// template's), the other names people use for it (aliases), and, for a one-to-one extension, the table it extends. A
// table needs the tables its links point to; the catalog is checked as the server starts, and a broken file stops it,
// naming the problem. Read once; they're data.
const folder = new URL("../../catalog/", import.meta.url);
/** The layers a catalog table may be kept by (D-252). */
const LAYERS = Object.freeze(["calendars", "contacts"]);

/** Whether a field type is one tables have. */
export const knownType = (type) => Object.hasOwn(STORAGE_TYPES, String(type));

/** A name as the catalog compares names: lower case, words joined by _ ("To-do list" → "to_do_list"). */
const plainName = (name) => String(name ?? "").trim().toLowerCase().replace(/[\s\-']+/gu, "_").replace(/[^a-z0-9_]/gu, "");

/** The catalog tables a table's links point to, itself aside, in its fields' order. */
export const needsOf = (entry) => [...new Set(entry.fields.filter((field) => field.type === "link" && field.target !== entry.key).map((field) => field.target))];

/**
 * The catalog tables a template is built on (its `uses`) with every table they need in turn, each once, by key: what
 * installing it makes.
 * @param {{ uses?: string[] }} template
 */
export function catalogTablesUsed(template) {
  const used = new Set();
  const use = (key) => {
    if (used.has(key) || !CATALOG.has(key)) return;
    used.add(key);
    needsOf(CATALOG.get(key)).forEach(use);
  };
  (template.uses || []).forEach(use);
  return used;
}

/** The link field an extension has to the table it extends, as a template field: required and one-to-one. */
const extensionLink = (entry) => entry.fields.find((field) => field.type === "link" && field.target === entry.extends && field.unique === true && field.required === true);

/**
 * The problems of a catalog, each a sentence naming its table: keys, field types, links that point at no catalog table,
 * a choice's look the platform can't draw or moves a home would refuse (D-334: values it lacks, a stamp on no date
 * field), an extension without its one-to-one link, tables that need each other round in a circle, names used twice,
 * and seed rows naming fields the table lacks. Empty when it's sound.
 * @param {object[]} entries the catalog's tables
 */
export function catalogProblems(entries) {
  const problems = [];
  const keys = new Map(entries.map((entry) => [entry.key, entry]));
  const names = new Map();
  for (const entry of entries) {
    const at = `Catalog table "${entry.key}"`;
    if (!/^[a-z][a-z0-9_]{0,63}$/u.test(String(entry.key))) problems.push(`${at}: its key must be a–z, 0–9 and _.`);
    if (!entry.label || !entry.description) problems.push(`${at}: it needs a label and a one-line description.`);
    const fieldKeys = new Set();
    for (const field of entry.fields || []) {
      if (fieldKeys.has(field.key)) problems.push(`${at}: field "${field.key}" appears twice.`);
      fieldKeys.add(field.key);
      if (!knownType(field.type)) problems.push(`${at}: field "${field.key}" has an unknown type "${field.type}".`);
      if (field.type === "link" && !keys.has(field.target)) problems.push(`${at}: field "${field.key}" links to "${field.target}", which isn't in the catalog.`);
      if (field.type === "choice") problems.push(...choiceProblems(at, field, entry.fields));
    }
    if (!(entry.fields || []).some((field) => field.type === "text" || field.type === "link")) problems.push(`${at}: it needs a text or link field.`);
    if (entry.extends !== undefined && (!keys.has(entry.extends) || !extensionLink(entry))) {
      problems.push(`${at}: it extends "${entry.extends}", so it needs a required, one-to-one link field to that catalog table.`);
    }
    for (const name of [entry.key, entry.label, ...(entry.aliases || [])].map(plainName)) {
      const other = names.get(name);
      if (other && other !== entry.key) problems.push(`${at}: the name "${name}" is also "${other}"'s.`);
      names.set(name, entry.key);
    }
    // A layer table (D-252): the layer that fills it is known, and every field it keeps is the table's own.
    if (entry.layer !== undefined && !LAYERS.includes(entry.layer)) problems.push(`${at}: its layer "${entry.layer}" is none of ${LAYERS.join(", ")}.`);
    for (const key of entry.managed || []) {
      if (!fieldKeys.has(key)) problems.push(`${at}: its layer keeps field "${key}", which it lacks.`);
    }
    if ((entry.managed || []).length && entry.layer === undefined) problems.push(`${at}: it names fields a layer keeps, but no layer.`);
    // A list's fields (D-311): the yes/no field ticking which takes a thing off it, and the one that marks it finished.
    for (const [role, key] of Object.entries(entry.list || {})) {
      if (!["takeOff", "finished"].includes(role)) {
        problems.push(`${at}: its list names "${role}", which is neither takeOff nor finished.`);
      } else if (!(entry.fields || []).some((field) => field.key === key && field.type === "yesno")) {
        problems.push(`${at}: its list's ${role} is "${key}", which isn't one of its yes/no fields.`);
      }
    }
    for (const row of entry.seed || []) {
      for (const name of Object.keys(row).filter((name) => !fieldKeys.has(name))) problems.push(`${at}: a seed row names field "${name}", which it lacks.`);
    }
  }
  // Needs in a circle would never finish being made.
  const state = new Map();
  const visit = (key, path) => {
    if (state.get(key) === "done" || !keys.has(key)) return;
    if (state.get(key) === "visiting") {
      problems.push(`Catalog tables need each other in a circle: ${[...path, key].join(" → ")}.`);
      return;
    }
    state.set(key, "visiting");
    for (const need of needsOf(keys.get(key))) visit(need, [...path, key]);
    state.set(key, "done");
  };
  for (const key of keys.keys()) visit(key, []);
  return problems;
}

/**
 * A catalog choice field's problems (D-334), as a home would refuse them when it makes the table (fieldDecorations.js):
 * each look one the platform draws, and its moves between its own values, each stamp on one of the table's date fields.
 */
function choiceProblems(at, field, fields) {
  const { values, looks } = splitChoices(field.choices || []);
  const problems = Object.entries(looks).map(([value, look]) => lookProblem(value, look)).filter(Boolean).map((problem) => `${at}: field "${field.key}": ${problem}`);
  if (field.moves === undefined || field.moves === null) return problems;
  const { moves, problem } = cleanMoves(field.moves, values);
  const stamped = problem ? { problem } : stampsByIds(moves, fields.map((each) => ({ ...each, id: each.key })));
  if (stamped.problem) problems.push(`${at}: field "${field.key}"'s moves: ${stamped.problem}`);
  return problems;
}

function loadCatalog() {
  const entries = readdirSync(folder)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => JSON.parse(readFileSync(new URL(name, folder), "utf8")));
  const problems = catalogProblems(entries);
  if (problems.length) throw new Error(`The shared tables' catalog (packages/apps/catalog) is broken:\n- ${problems.join("\n- ")}`);
  return new Map(entries.map((entry) => [entry.key, Object.freeze(entry)]));
}

/** The catalog, by key. */
export const CATALOG = loadCatalog();

/**
 * The fields of a layer's own tables that link a calendar or book to its provider, or a record to one (D-252, extended
 * by the security pass, 5 Dec 2026): what it is, whose account it's read as and where its reading stands. Kept like a
 * layer's managed fields (registry.js keepLayerField): removed or renamed, a field of the same name added after would
 * be one the layers' locks (layerLocks.js) and reads disagree on.
 */
export const LAYER_LINKS = Object.freeze({
  calendars: Object.freeze({ layer: "calendars", fields: Object.freeze(["provider", "account", "external_id", "linked_by", "cursor", "page_cursor", "channel_id", "channel_resource"]) }),
  address_books: Object.freeze({ layer: "contacts", fields: Object.freeze(["provider", "account", "external_id", "linked_by", "cursor", "page_cursor"]) }),
  calendar_events: Object.freeze({ layer: "calendars", fields: Object.freeze(["event", "calendar", "external_id"]) }),
  contact_sources: Object.freeze({ layer: "contacts", fields: Object.freeze(["contact", "address_book", "external_id"]) })
});

/**
 * A home's table the layer keeps fields of (D-252): the catalog's `events` (the calendar layer) and `contacts` (the contacts
 * layer), by the home table's key. Answers `{ layer, managed }`, the managed fields' keys, or null.
 * @param {string} tableKey
 */
export function layerTableOf(tableKey) {
  const entry = CATALOG.get(String(tableKey));
  return entry?.layer ? { layer: entry.layer, managed: entry.managed || [] } : null;
}

/**
 * A shared list's own fields, by the home table's key (D-311, bug 64): `takeOff`, the yes/no field ticking which takes a
 * thing off the list (Shopping's "removed"), and `finished`, the one marking it done or bought: a bot ticking it takes
 * nothing off, though the list no longer shows a thing finished. Null for a table the catalog declares no list fields of.
 * @param {string} tableKey
 */
export function listOf(tableKey) {
  return CATALOG.get(String(tableKey))?.list ?? null;
}

/**
 * The catalog table a name means, by its key, label or one of its aliases, singular or plural ("contact", "Tasks",
 * "to-do list"), or null. What a bot or the Builder would make a second table for is found by this.
 * @param {string} name
 */
export function catalogMatch(name) {
  const wanted = plainName(name);
  if (!wanted) return null;
  const forms = [wanted, `${wanted}s`, wanted.replace(/s$/u, ""), wanted.replace(/ies$/u, "y"), wanted.replace(/y$/u, "ies")];
  for (const form of forms) {
    for (const entry of CATALOG.values()) {
      if ([entry.key, entry.label, ...(entry.aliases || [])].some((known) => plainName(known) === form)) return entry.key;
    }
  }
  return null;
}

/**
 * Making a home's shared tables from the catalog (D-130), with the registry and the data gate. Each is made once: a
 * home's table with the same key is reused and gets only the fields it lacks, and nothing is renamed or removed.
 * @param {object} dependencies
 * @param {import("./types.js").Registry} dependencies.registry
 * @param {{ create: Function }} dependencies.gate the data gate, which adds seed rows
 */
export function createTableCatalog({ registry, gate }) {
  /** The catalog's tables as bots read them: key, label, one-line description, other names, and what one extends. */
  const entries = () => [...CATALOG.values()].map((entry) => ({
    key: entry.key,
    label: entry.label,
    description: entry.description,
    aliases: entry.aliases || [],
    ...(entry.extends ? { extends: entry.extends } : {})
  }));

  /** What a bot is told when it would make a second table for a shared one (`key`), as `name`. */
  const useInstead = (key, name) =>
    `"${name}" is what the shared ${CATALOG.get(key).label} table ("${key}") is for: add it with table_ensure, then add any fields it lacks ` +
    "with table_field_add, or a one-to-one extension with table_extend. Never make a second table for it.";

  const liveByKey = async (key, options) => {
    const tables = await registry.loadTables(options);
    return tables.find((table) => !table.obsolete && table.key === key) || null;
  };

  /**
   * Makes `entry`'s table, or adds the fields an existing one lacks; answers whether it made it and the table as it is
   * now: the one it made or found, with the fields it added, read again only after a change it can't follow.
   */
  async function ensureFields(ctx, entry) {
    const { actor, options } = ctx;
    const self = (field) => field.type === "link" && field.target === entry.key;
    let existing = await liveByKey(entry.key, options);
    let made = false;
    if (!existing) {
      // A link to itself waits until the table is there. One its template keeps each person's own is made so (D-145).
      const fields = entry.fields.filter((field) => !self(field));
      const personal = entry.personal === true ? { personal: true } : {};
      // One its template keeps to the home's owners and admins is made so (D-138, amended 2026-12-23).
      const access = entry.access ? { access: entry.access } : {};
      const created = await registry.createTable(actor, { key: entry.key, label: entry.label, fields, ...personal, ...access }, options)
        .catch((error) => {
          // Another bot made it a moment ago: reuse theirs.
          if (error?.code === "apps_table_key_taken") return null;
          throw error;
        });
      made = Boolean(created);
      existing = created ?? (await liveByKey(entry.key, options));
    }
    // Read again only after a change this can't follow: a field another bot added meanwhile, or a choice added.
    let stale = false;
    // The fields it lacks, added together (registry.js addFields); when another bot added one of them a moment ago, each
    // of the rest on its own, reusing theirs.
    const lacking = entry.fields.filter((wanted) => !existing.fields.some((have) => !have.obsolete && have.key === wanted.key));
    const takenMeanwhile = (error) => {
      if (error?.code !== "apps_field_key_taken") throw error;
      return true;
    };
    if (lacking.length) {
      const added = await registry.addFields(actor, entry.key, lacking, options).catch((error) => {
        takenMeanwhile(error);
        return null;
      });
      if (added) {
        existing = { ...existing, fields: [...existing.fields, ...added] };
      } else {
        stale = true;
        for (const field of lacking) await registry.addField(actor, entry.key, field, options).catch(takenMeanwhile);
      }
    }
    // A choice the catalog has that a field made before it lacks (a layer's new provider) is added; none is taken away.
    for (const wanted of entry.fields.filter((field) => field.type === "choice" && field.choices?.length)) {
      const have = existing.fields.find((field) => !field.obsolete && field.key === wanted.key && field.type === "choice");
      const missing = have && wanted.choices.some((choice) => !(have.options?.choices || []).includes(choiceValue(choice)));
      if (missing) {
        stale = true;
        await registry.addChoices(actor, have.id, wanted.choices.map(choiceValue), options);
      }
    }
    if (stale) existing = await liveByKey(entry.key, options);
    // The fields made before the catalog gave them looks or moves take them, where they have none of their own (D-334,
    // D-169's amendment of 2026-12-22), together in one change.
    const decorated = made ? [] : entry.fields.flatMap((wanted) => {
      const have = existing.fields.find((field) => !field.obsolete && field.key === wanted.key);
      const given = have && decorations(wanted, have, existing.fields);
      return given ? [{ fieldId: have.id, input: given, ofCatalog: true }] : [];
    });
    if (!decorated.length) return { made, table: existing };
    await registry.changeManyChecks(actor, decorated, options);
    return { made, table: await liveByKey(entry.key, options) };
  }

  /**
   * A catalog table in the home, with the tables it needs first (those its links point to), each made or completed
   * once; seed rows go only into a table this made. Answers the table as the registry has it now and the keys of the
   * tables made, in the order they were.
   * @param {{ actor: object, options: object, via?: object }} ctx a gate ctx
   * @param {string} key a catalog key
   */
  async function ensureTable(ctx, key, made = []) {
    const entry = CATALOG.get(key);
    if (!entry) throw new RegistryError(404, `There's no shared table "${key}".`, { code: "apps_catalog_table_unknown", params: { key: String(key) } });
    for (const need of needsOf(entry)) await ensureTable(ctx, need, made);
    const ensured = await ensureFields(ctx, entry);
    if (ensured.made) {
      made.push(entry.key);
      const seedCtx = { ...ctx, via: ctx.via || { kind: "catalog", table: entry.key } };
      for (const row of entry.seed || []) await gate.create(seedCtx, entry.key, row);
    }
    return { table: ensured.table, made };
  }

  /**
   * A home's one-to-one extension of a table (D-130): `key`'s table holds more about each record of `base`, one row at
   * most per record, through a required, one-to-one link named after the base ("contact" for contacts). A catalog base
   * is made first. Its key can't be a shared table's or one of their names: those are the catalog's own.
   * @param {{ actor: object, options: object }} ctx
   * @param {string} base the table it extends, a catalog key or the home's own table
   * @param {{ key: string, label?: string, fields?: object[] }} extension
   */
  async function ensureExtension(ctx, base, { key, label, fields = [] }) {
    const taken = catalogMatch(key);
    if (taken) {
      throw new RegistryError(409, `"${key}" is the shared ${CATALOG.get(taken).label} table's name: use it, or name the extension otherwise.`, {
        code: "apps_table_in_catalog",
        params: { key: String(key), table: taken }
      });
    }
    const made = [];
    const baseTable = CATALOG.has(base) ? (await ensureTable(ctx, base, made)).table : await liveByKey(base, ctx.options);
    if (!baseTable) throw new RegistryError(404, `There's no table "${base}" to extend.`, { code: "apps_extension_base_missing", params: { base: String(base) } });
    const singular = (name) => name.replace(/ies$/u, "y").replace(/s$/u, "");
    const link = { key: singular(baseTable.key), label: singular(baseTable.label), type: "link", target: baseTable.key, required: true, unique: true };
    const existing = await liveByKey(key, ctx.options);
    const holds = existing?.fields.find((field) => !field.obsolete && field.type === "link" && field.options?.target === baseTable.id && field.options?.unique === true);
    if (existing && !holds) {
      throw new RegistryError(409, `"${key}" is already a table, and not a one-to-one extension of ${baseTable.label}.`, {
        code: "apps_extension_key_taken",
        params: { key: String(key), base: baseTable.key }
      });
    }
    const wanted = { key, label, extends: baseTable.key, fields: [link, ...fields.filter((field) => field.key !== link.key)] };
    const ensured = await ensureFields(ctx, wanted);
    if (ensured.made) made.push(key);
    return { table: ensured.table, made };
  }

  /**
   * A bot template's own table (D-130), linked to the shared ones (bills to organisations): the shared tables it links to
   * first, then made, or completed with the fields it lacks. Its key is never a shared table's or one of their names.
   * @param {{ actor: object, options: object }} ctx
   * @param {{ key: string, label?: string, fields: object[] }} own
   */
  async function ensureOwnTable(ctx, own) {
    const taken = catalogMatch(own.key) || catalogMatch(own.label);
    if (taken) {
      throw new RegistryError(409, `"${own.key}" is the shared ${CATALOG.get(taken).label} table's name.`, {
        code: "apps_table_in_catalog",
        params: { key: String(own.key), table: taken }
      });
    }
    const made = [];
    for (const target of needsOf(own).filter((key) => CATALOG.has(key))) await ensureTable(ctx, target, made);
    const ensured = await ensureFields(ctx, own);
    if (ensured.made) made.push(own.key);
    return { table: ensured.table, made };
  }

  return Object.freeze({
    ensureTable,
    ensureExtension,
    ensureOwnTable,
    match: catalogMatch,
    entries,
    useInstead
  });
}
