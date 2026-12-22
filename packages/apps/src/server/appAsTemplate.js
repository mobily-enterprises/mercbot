import { movesByNames } from "../shared/choiceMoves.js";
import { tableFormulaToNames } from "../shared/definitions.js";
import { choicesWithLooks } from "../shared/choiceLooks.js";
import { isLookup, lookupStep } from "../shared/lookups.js";
import { noOverlapByNames } from "../shared/noOverlap.js";
import { remindByNames } from "../shared/reminders.js";
import { PREVIOUS_KEY, repeatByNames } from "../shared/repeats.js";
import { isPersonal } from "../shared/tableAccess.js";
import { uniqueTogetherByNames } from "../shared/uniqueTogether.js";
import { humanize } from "./registry.js";
import { CATALOG, catalogTablesUsed } from "./tableCatalog.js";
import { liveScripts } from "./scripts.js";
import { copyNamedBack, ownCopy } from "./templateCopies.js";
import { BUNDLED_TEMPLATES, tablesNamed, templateNamed } from "./templates.js";
import { GateError } from "./validate.js";

// An app's design written out as a ready-made app's file (D-300), for proposing it to BotApps: its screens, tables and
// scripts with their tests, by names as a template has them, and nothing of the home's: no records, no sample, no ids.

/** A template's key: a–z, 0–9 and _, as the BotApps repository checks it (appCatalogue.js KEY), at most this long. */
const KEY_LENGTH = 40;
/** A table named in a script's code: a quoted word, as a copy renames them (templateCopies.js). */
const QUOTED = /(["'`])([a-z][a-z0-9_]*)\1/gu;
/** A word a key could be: what the design names, for the shared tables' fields it uses. */
const WORD = /[a-z][a-z0-9_]*/gu;
/** What a template takes from the one it improves, as it is: its look, who it's for, its words, needs and upgrades. */
const KEPT = Object.freeze(["icon", "glyph", "color", "audiences", "description", "needs", "upgrades"]);

/**
 * A key for a new app from its name, never a ready-made app's (the one this server has now or the bundled one): the
 * name's words in lower case joined by _, then _2, _3... while a ready-made app has it, so a new app never takes the
 * place of another.
 * @param {string} name
 */
function freeKey(name) {
  const plain = String(name).toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/gu, "_").replace(/^_+|_+$/gu, "");
  const base = (/^[a-z][a-z0-9_]/u.test(plain) ? plain : `app_${plain}`).slice(0, KEY_LENGTH).replace(/_+$/u, "");
  const taken = (key) => Boolean(templateNamed(key)) || BUNDLED_TEMPLATES.some((template) => template.key === key);
  let key = base;
  for (let n = 2; taken(key); n += 1) key = `${base.slice(0, KEY_LENGTH - String(n).length - 1).replace(/_+$/u, "")}_${n}`;
  return key;
}

/** A roll-up's settings by names (D-140), as a template writes them: the home stores the tables and fields by ids. */
function rollupByNames(rollup, tables) {
  const child = tables.find((table) => table.id === rollup.from);
  if (!child) return null;
  const fieldKey = (id) => child.fields.find((field) => field.id === id)?.key ?? null;
  return {
    from: child.key,
    link: fieldKey(rollup.link),
    measure: rollup.measure,
    ...(rollup.field ? { field: fieldKey(rollup.field) } : {}),
    ...(rollup.where ? { where: tableFormulaToNames(rollup.where, child) } : {})
  };
}

/**
 * A home's field as a template writes it: its key and type, and only what it sets beyond them, its links, roll-ups,
 * moves' stamps and reminder (D-334) by table and field keys; its label when it isn't the one its key gives, or when
 * `labelled` (its template writes it). Null for a link or roll-up whose table the home no longer has.
 */
function fieldByNames(field, table, tables, labelled) {
  const options = field.options || {};
  const target = options.target ? tables.find((entry) => entry.id === options.target)?.key : undefined;
  const rollup = options.rollup ? rollupByNames(options.rollup, tables) : undefined;
  // A lookup (D-334) by its link's key and the key of the field it shows.
  const step = isLookup(field) ? lookupStep(tables, table, field) : null;
  if ((options.target && !target) || (options.rollup && !rollup) || (isLookup(field) && !step)) return null;
  const label = field.label && (labelled || field.label !== humanize(field.key)) ? { label: field.label } : {};
  if (step) return { key: field.key, type: field.type, ...label, link: step.link.key, field: step.shown.key };
  const checks = ["min", "max", "pattern", "patternMessage", "default"].filter((check) => options[check] !== undefined && options[check] !== null);
  return {
    key: field.key,
    type: field.type,
    ...label,
    ...(options.required ? { required: true } : {}),
    ...(options.choices?.length ? { choices: choicesWithLooks(options) } : {}),
    ...(options.moves ? { moves: movesByNames(table, field) } : {}),
    ...(target ? { target } : {}),
    ...(options.multiple ? { multiple: true } : {}),
    ...(options.unique ? { unique: true } : {}),
    ...Object.fromEntries(checks.map((check) => [check, options[check]])),
    ...(options.formula ? { formula: tableFormulaToNames(options.formula, table) } : {}),
    ...(rollup ? { rollup } : {}),
    ...(options.remind ? { remind: remindByNames(table, options.remind) } : {})
  };
}

/**
 * A table's fields a template would write: the live ones, but a personal table's Whose, which `personal` stands for
 * (D-145), and a repeating table's Previous, which its `repeat` adds (D-334).
 */
const designFields = (table) => table.fields.filter((field) =>
  !field.obsolete && field.options?.owner !== true && !(table.repeat && field.key === PREVIOUS_KEY));

/** A script's settings by table keys, as saving keeps them (compareWithTemplate): without the label shown beside a table. */
function settingsByKey(settings) {
  if (!settings || typeof settings !== "object") return settings;
  const { tableLabel: _label, ...rest } = settings;
  if (rest.watch?.table) {
    const { tableLabel: _watchLabel, ...watch } = rest.watch;
    rest.watch = watch;
  }
  return rest;
}

/** A live script as a template writes it: its key, kind, summary and code, its tests with their rows, and its settings. */
const scriptByNames = (script) => ({
  key: script.key,
  kind: script.kind,
  summary: script.summary,
  code: script.code,
  ...(script.tests != null ? { tests: script.tests } : {}),
  ...(script.settings != null ? { settings: settingsByKey(script.settings) } : {})
});

/** The home's tables a script names: its settings' table or watched table, its tests' rows' tables and its code's quoted words. */
function scriptTables(script) {
  const named = [script.settings?.table, script.settings?.watch?.table];
  for (const entry of Array.isArray(script.tests) ? script.tests : []) named.push(...Object.keys(entry?.records || {}));
  for (const [, , word] of String(script.code || "").matchAll(QUOTED)) named.push(word);
  return named.filter((key) => typeof key === "string");
}

/**
 * The library bots a design comes with (D-148, D-297): an improvement keeps its template's, as the template writes them;
 * a new app its own bot when that bot is on a library template (the repository names only library bots), else none.
 */
async function designBots({ template, app, directory }, options) {
  if (template) return template.bots ? { bots: [...template.bots] } : template.bot ? { bot: template.bot } : {};
  if (!app.botId) return {};
  const own = await directory.findBot(String(app.botId), options);
  return own && !own.archivedAt && own.libraryTemplate ? { bot: own.libraryTemplate } : {};
}

/**
 * An app's design as a ready-made app's file (D-300): what proposing it to BotApps sends. Its live version, as people use
 * it, never a draft (409 apps_propose_unpublished when it has none). An app made from a ready-made app is an
 * improvement of it, keeping its key, look, words, needs, upgrades and bots; any other app is a new one, with a key of
 * its own from its name. Its tables are the ones its screens and scripts name, the tables they link to and, for an
 * improvement, its template's: the shared tables (the catalogue's) as `uses`, with only the fields the design names
 * beyond the catalogue's as an extension entry in `tables`, read back as templateTables and installing do; its own
 * tables whole. Everything is by key: tables, links, roll-ups, scripts' settings; a copy that started fresh has its own
 * tables named back as its template names them (copyNamedBack). Its live scripts come with their tests. Never a sample,
 * a record or an id from the home. Answers `{ template, kind: "new" | "improvement", improves: key | null }`.
 * @param {{ apps: object, appScripts: object, directory: { findBot: Function } }} parts the apps store, the app scripts'
 *   handle (its live scripts, scripts.js liveScripts), and the bots' directory, whose findBot names the library template
 *   the app's own bot is on
 * @param {object} options the call's
 * @param {string} slug the app
 */
export async function appAsTemplate({ apps, appScripts, directory }, options, slug) {
  const { app, definition, tables } = await apps.get(slug, { version: "live", botNames: true }, options);
  if (!app.liveVersionId || !definition) {
    throw new GateError(409, "Publish the app first: only a published app can be proposed.", {
      code: "apps_propose_unpublished",
      params: { app: app.slug }
    });
  }
  const improves = app.templateKey || null;
  const template = improves ? templateNamed(improves) : null;
  // The template as this app has it in the home: a copy that started fresh, on its own tables (ownCopy).
  const base = template ? ownCopy(template, app.templateCopy) : null;
  const live = new Map(tables.filter((table) => !table.obsolete).map((table) => [table.key, table]));
  const saved = await liveScripts(appScripts, app.id, tables, options);
  // The words the design names, for the fields of a shared table it uses beyond the catalogue's: a field another app
  // added to a shared table (Meal planner's on shopping items) isn't this one's.
  const words = new Set(JSON.stringify([definition, saved.map(({ code, settings, tests }) => [code, settings, tests])]).match(WORD));
  const baseExtras = new Map((base?.tables || [])
    .filter((table) => CATALOG.has(table.key))
    .map((table) => [table.key, new Set(table.fields.map((field) => field.key))]));
  const extrasOf = (table) => {
    const catalogued = new Set(CATALOG.get(table.key).fields.map((field) => field.key));
    const kept = baseExtras.get(table.key);
    return designFields(table).filter((field) => !catalogued.has(field.key) && (words.has(field.key) || kept?.has(field.key)));
  };
  const fieldsOf = (table) => (CATALOG.has(table.key) ? extrasOf(table) : designFields(table));
  // The tables it uses, in order: its template's (as the template lists them), those its screens and scripts name, then
  // those their fields link to or add up, each once.
  const used = [];
  const use = (key) => {
    if (live.has(key) && !used.includes(key)) used.push(key);
  };
  [...(base?.uses || []), ...(base?.tables || []).map((table) => table.key)].forEach(use);
  tablesNamed(definition, tables).forEach(use);
  saved.flatMap(scriptTables).forEach(use);
  for (let at = 0; at < used.length; at += 1) {
    for (const field of fieldsOf(live.get(used[at]))) {
      const { target, rollup } = field.options || {};
      for (const id of [target, rollup?.from].filter(Boolean)) {
        const linked = tables.find((table) => table.id === id);
        if (linked) use(linked.key);
      }
    }
  }
  // Its template's shared tables as the template lists them; then any other, unless one listed needs it, which is made
  // with that one (catalogTablesUsed).
  const uses = (base?.uses || []).filter((key) => used.includes(key));
  for (const key of used.filter((entry) => CATALOG.has(entry) && !uses.includes(entry))) {
    if (!catalogTablesUsed({ uses }).has(key)) uses.push(key);
  }
  // The labels its template writes, which an improvement keeps, even one its key would give.
  const labelled = new Set((base?.tables || []).flatMap((table) => [
    ...(table.label ? [table.key] : []),
    ...table.fields.filter((field) => field.label).map((field) => `${table.key}.${field.key}`)
  ]));
  const tableOf = (table) => {
    const fields = fieldsOf(table).map((field) => fieldByNames(field, table, tables, labelled.has(`${table.key}.${field.key}`))).filter(Boolean);
    if (CATALOG.has(table.key)) return fields.length ? { key: table.key, fields } : null;
    return {
      key: table.key,
      ...(table.label && (labelled.has(table.key) || table.label !== humanize(table.key)) ? { label: table.label } : {}),
      ...(isPersonal(table) ? { personal: true } : {}),
      ...(table.repeat ? { repeat: repeatByNames(table) } : {}),
      ...(uniqueTogetherByNames(table) ? { unique: uniqueTogetherByNames(table) } : {}),
      fields,
      ...(noOverlapByNames(table) ? { noOverlap: noOverlapByNames(table) } : {}) // D-334
    };
  };
  const design = copyNamedBack(template, {
    definition,
    tables: used.map((key) => tableOf(live.get(key))).filter(Boolean),
    scripts: saved.map(scriptByNames)
  }, template ? app.templateCopy : null);
  const look = template
    ? Object.fromEntries(KEPT.filter((key) => template[key] !== undefined).map((key) => [key, structuredClone(template[key])]))
    : { icon: app.icon, color: app.color, audiences: [], description: app.name };
  return {
    template: {
      key: improves || freeKey(app.name),
      name: template?.name || app.name,
      ...look,
      ...(await designBots({ template, app, directory }, options)),
      ...(uses.length ? { uses } : {}),
      tables: design.tables,
      ...(design.scripts.length ? { scripts: design.scripts } : {}),
      definition: design.definition
    },
    kind: improves ? "improvement" : "new",
    improves
  };
}
