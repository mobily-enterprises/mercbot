import variant from "@jitl/quickjs-wasmfile-release-sync";
import { newQuickJSWASMModuleFromVariant } from "quickjs-emscripten-core";
import { checkApp } from "../shared/check.js";
import { scriptWrites } from "../shared/listParts.js";
import { splitChoices } from "../shared/choiceLooks.js";
import { PREVIOUS_KEY, repeatByIds } from "../shared/repeats.js";
import { uniqueTogetherByIds } from "../shared/uniqueTogether.js";
import { isLookup, lookupShows } from "../shared/lookups.js";
import { madeAccess } from "../shared/tableAccess.js";
import { CATALOG, catalogTablesUsed } from "./tableCatalog.js";
import { upgradesProblems } from "./dataUpgrades.js";
import { sampleDayProblems } from "./sampleDays.js";
import { createScriptChecks } from "./scriptChecks.js";
import { createScriptPool } from "./scriptPool.js";
import { botsOf, botsProblems, templateVersionNow, templateVersionOf, useTemplate } from "./templates.js";

// BotApps from their own repository (D-216, D-221): updating a ready-made app doesn't mean a redeploy. Each app is read
// from the repository a copy's configuration names when it's opened, checked as the bundled apps are, and taken in only
// when every check passes (createAppCatalogue, below); homes take its new version through Has updates (D-162).

/** The most apps the repository's list is read for, and the most one app's file may be. */
const MOST_APPS = 200;
const MOST_FILE_BYTES = 512 * 1024;
const REPOSITORY = /^https:\/\/github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/u;
const KEY = /^[a-z][a-z0-9_]{1,39}$/u;

/** The repository a configuration names, as its owner and name; null for none, and an error for one not on GitHub. */
export function repositoryOf(config) {
  const given = String(config?.appsCatalogue?.repository || "").trim().replace(/\.git$/u, "").replace(/\/+$/u, "");
  if (!given) return null;
  const [, owner, name] = REPOSITORY.exec(given) || [];
  if (!owner) throw new Error(`appsCatalogue.repository is a GitHub repository's address, such as https://github.com/<owner>/<repo>: "${given}" isn't.`);
  return { owner, name, address: `https://github.com/${owner}/${name}`, ref: String(config.appsCatalogue.ref || "main") };
}

/** A template field's choices as a field keeps them (registry.js validateField): words, and their looks by them. */
function choicesOf(field) {
  if (!Array.isArray(field.choices)) return { choices: field.choices };
  const { values, looks } = splitChoices(field.choices);
  return { choices: values, ...(Object.keys(looks).length ? { looks } : {}) };
}

/** The tables an app is checked on: the shared ones it uses with those they need, its own, as installing makes them. */
export function templateTables(template) {
  const shared = catalogTablesUsed(template);
  const sharedTables = [...shared].map((key) => CATALOG.get(key)).map((entry) => {
    const extra = template.tables.find((table) => table.key === entry.key);
    if (!extra) return entry;
    const added = extra.fields.filter((field) => !entry.fields.some((known) => known.key === field.key));
    return { ...entry, fields: [...entry.fields, ...added] };
  });
  const whose = { key: "whose", type: "person", options: { owner: true } };
  const ownTables = template.tables.filter((table) => !shared.has(table.key));
  // A repeating table's Previous field (D-334), the link its repeat adds from each next record to the one it follows.
  const previous = (table) => ({ key: PREVIOUS_KEY, type: "link", target: table.key });
  const madeFields = (table) => [...table.fields, ...(table.personal ? [whose] : []), ...(table.repeat ? [previous(table)] : [])];
  const made = (table) => (table.personal || table.repeat ? { ...table, fields: madeFields(table) } : table);
  const own = [...sharedTables, ...ownTables.map(made)];
  // A lookup (D-334) names its link and the linked table's field by ids, as installing stores them.
  const lookupOf = (table, field) => {
    const target = table.fields.find((entry) => entry.key === field.link)?.target;
    return { link: `f_${table.key}_${field.link}`, field: `f_${target}_${field.field}` };
  };
  const tables = own.map((table) => ({
    id: `t_${table.key}`,
    key: table.key,
    label: table.label || table.key,
    // Who reads and changes it once installed (D-138, amended 2026-12-23): everyone, or the home's owners and admins.
    access: madeAccess(table.access) ?? null,
    obsolete: false,
    fields: table.fields.map((field) => ({
      id: `f_${table.key}_${field.key}`,
      key: field.key,
      label: field.label || field.key,
      type: field.type,
      // A field's choices as installing keeps them (D-334): their words, and each one's look beside them.
      options: {
        required: field.required,
        ...choicesOf(field),
        target: field.target && `t_${field.target}`,
        ...(field.multiple ? { multiple: true } : {}),
        ...(field.unique ? { unique: true } : {}),
        ...(field.rollup ? { rollup: field.rollup } : {}),
        // Its moves, default and sequence settings, and a lookup's link and field (D-334), as the field keeps them.
        ...Object.fromEntries(["moves", "default", "prefix", "start", "pad"].filter((key) => field[key] !== undefined).map((key) => [key, field[key]])),
        ...(field.type === "lookup" ? lookupOf(table, field) : {}),
        ...(field.options?.owner ? { owner: true } : {})
      },
      obsolete: false
    }))
  }));
  // Each lookup shows as the field it reads at last, as a home's loaded tables say (tables.js loadTables).
  for (const table of tables) {
    const shown = (field) => ({ ...field, options: { ...field.options, shows: lookupShows(tables, table, field) } });
    table.fields = table.fields.map((field) => (isLookup(field) ? shown(field) : field));
  }
  return tables;
}

/** Where a problem with the whole app, rather than one of its parts, is. */
const THE_APP = "the app";

/** A templateProblems problem as a sentence says it: where it is, unless it is the whole app's, then what's wrong. */
export const problemInWords = ({ where, message }) => (where === THE_APP ? message : `${where}: ${message}`);

/** Whether an app has what every check reads: a key by KEY's rule, a name, a definition and its tables. */
const isWhole = (template) => KEY.test(String(template?.key || "")) && Boolean(String(template.name || "").trim()) && Boolean(template.definition) && Array.isArray(template.tables);

/** Whether an app's shared tables (its `uses`, none when absent) are a list of keys. */
const usesKeys = (template) => template.uses === undefined || (Array.isArray(template.uses) && template.uses.every((key) => typeof key === "string"));

/**
 * What's wrong with one app, each problem in words with where it is: none when it is whole, no larger than
 * MOST_FILE_BYTES, passes the save check on its own tables, has sound upgrades, names its bots well, a sample with dates
 * names its sampleDay, and every script is well formed and passes its own tests. These are the checks a repository's
 * commit runs; given `libraryBots` (a Set of slugs or a `knowsBot(slug)` test), each bot it names must be one of them.
 * @param {any} template
 * @param {{ checkScript: Function, runTests: Function }} scriptChecks
 * @param {{ libraryBots?: ReadonlySet<string> | ((slug: string) => boolean) }} [options]
 * @returns {Promise<Array<{ where: string, message: string }>>}
 */
export async function templateProblems(template, { checkScript, runTests }, { libraryBots } = {}) {
  const atApp = (message) => ({ where: THE_APP, message });
  if (!isWhole(template)) {
    return [atApp("an app has a key (a–z, 0–9 and _), a name, a definition and its tables")];
  }
  // Every check below reads the shared tables it uses, so those are a list of keys first.
  if (!usesKeys(template)) return [atApp("its shared tables (uses) are a list of the shared tables' keys")];
  const problems = [];
  if (Buffer.byteLength(JSON.stringify(template), "utf8") > MOST_FILE_BYTES) problems.push(atApp(`it's larger than ${MOST_FILE_BYTES / 1024} KB`));
  const botProblems = botsProblems(template);
  problems.push(...[...upgradesProblems(template), ...botProblems].map(atApp));
  if (libraryBots && !botProblems.length) {
    const knows = typeof libraryBots === "function" ? libraryBots : (slug) => libraryBots.has(slug);
    problems.push(...botsOf(template).filter((slug) => !knows(slug)).map((slug) => atApp(`its bot "${slug}" isn't in the library`)));
  }
  // Each shared table it uses is one of the catalog's, as installing the app would refuse any other.
  problems.push(...(template.uses ?? []).filter((key) => !CATALOG.has(key)).map((key) => atApp(`it uses "${key}", which isn't one of the shared tables`)));
  // A table is everyone's in the home, or kept to its owners and admins (D-138, amended 2026-12-23), as installing makes it.
  for (const table of template.tables.filter((entry) => madeAccess(entry?.access) === undefined)) {
    problems.push({ where: `table ${table.key}`, message: 'its access is "managers" (the home\'s owners and admins alone), or none for everyone' });
  }
  // Each choice's look is one the platform draws (D-334), as installing the app would refuse it.
  for (const table of template.tables) {
    for (const field of Array.isArray(table?.fields) ? table.fields : []) {
      const { problem } = splitChoices(field?.choices);
      if (problem) problems.push({ where: `table ${table.key}, field ${field.key}`, message: problem });
    }
  }
  const tables = templateTables(template);
  // A repeating table's repeat names its own fields (D-334), as installing the app would refuse it.
  for (const table of template.tables.filter((entry) => entry?.repeat)) {
    const { problem } = repeatByIds(table.repeat, tables.find((entry) => entry.key === table.key)?.fields || []);
    if (problem) problems.push({ where: `table ${table.key}`, message: `its repeat: ${problem}` });
  }
  // A table's fields unique together name its own fields (D-334), as installing the app would refuse them.
  for (const table of template.tables.filter((entry) => entry?.unique)) {
    const { problem } = uniqueTogetherByIds(table.unique, tables.find((entry) => entry.key === table.key)?.fields || []);
    if (problem) problems.push({ where: `table ${table.key}`, message: `its unique together: ${problem}` });
  }
  // A sample with dates names the day it was written for, which installing moves them on from.
  const named = `${template.key}: `;
  const unnamed = (problem) => (problem.startsWith(named) ? problem.slice(named.length) : problem);
  problems.push(...sampleDayProblems(template, tables).map((problem) => atApp(unnamed(problem))));
  const scripts = (template.scripts || []).map((script) => ({
    key: script.key,
    kind: script.kind,
    params: script.settings?.params || [],
    writes: scriptWrites(script.code)
  }));
  problems.push(...checkApp(template.definition, tables, { scripts }).map(({ path, message }) => ({ where: path, message })));
  for (const script of template.scripts || []) {
    const where = `script ${script.key}`;
    const { errors } = checkScript(script, tables);
    if (errors.length) {
      problems.push(...errors.map((error) => ({ where, message: `${error.path}: ${error.message}` })));
      continue;
    }
    const failed = (await runTests(script, tables)).filter((result) => !result.passed);
    problems.push(...failed.map((result) => ({ where, message: `its test "${result.name}" failed` })));
  }
  return problems;
}

/**
 * What's wrong with a set of apps, each problem naming its app: each one's templateProblems (given `libraryBots`, its
 * bots in the library too), and no two with one key.
 * @param {ReadonlyArray<any>} templates
 * @param {{ checkScript: Function, runTests: Function }} scriptChecks
 * @param {{ libraryBots?: ReadonlySet<string> | ((slug: string) => boolean) }} [options]
 */
export async function catalogueProblems(templates, scriptChecks, { libraryBots } = {}) {
  const problems = [];
  const keys = new Set();
  if (!templates.length) problems.push("the repository has no apps in templates/");
  for (const template of templates) {
    const named = KEY.test(String(template?.key || "")) ? template.key : "an app";
    const found = await templateProblems(template, scriptChecks, { libraryBots });
    if (isWhole(template)) {
      if (keys.has(template.key)) problems.push(`${template.key}: two apps have this key`);
      keys.add(template.key);
    }
    problems.push(...found.map((problem) => `${named}: ${problemInWords(problem)}`));
  }
  return problems;
}

/** Scripts' checks and tests on a pool of their own, made only when a catalogue is first checked. */
function scriptChecksWhenNeeded() {
  let pool = null;
  let checks = null;
  let quickjs = null;
  const made = () => (checks ??= createScriptChecks({
    pool: (pool = createScriptPool({ warm: 0, size: 1 })),
    ready: async () => (quickjs ||= await newQuickJSWASMModuleFromVariant(variant))
  }));
  return {
    checkScript: (...args) => made().checkScript(...args),
    runTests: (...args) => made().runTests(...args),
    close: () => pool?.close()
  };
}

/** What `textUpTo` answers for a body past its limit. */
const TOO_LARGE = Symbol("too large");

/**
 * A response's text, read only up to `most` bytes: past them the read stops and TOO_LARGE is the answer, so a file
 * over the limit is never held whole (the gallery reads up to MOST_APPS at once).
 * @param {Response} response
 * @param {number} most
 */
async function textUpTo(response, most) {
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks).toString("utf8");
    size += value.byteLength;
    if (size > most) {
      await reader.cancel();
      return TOO_LARGE;
    }
    chunks.push(value);
  }
}

/** How long a server keeps what it read of an app, or of the repository's list, before reading it again. */
const KEPT_MS = 5 * 60_000;
/**
 * How old the repository's list must be before Check for updates reads it again (D-248): it comes from GitHub's API,
 * which answers an address 60 times an hour without a key.
 */
const LIST_CHECKED_MS = 60_000;

/**
 * The ready-made apps checked on demand (D-216, amended by the owner, 3 Dec 2026: "the server … asks the github server
 * whether that particular app has a new version … when the app is launched"). When an app made from a template is
 * opened, or the apps list or the Templates gallery is, the server reads that app's file from the repository (raw, no
 * key) and, when its version differs from the one here and it passes every check the apps shipped with Mercbot pass,
 * takes it in place of that one app (`useTemplate`), so the app shows Has updates (D-162); its bots must be in this
 * server's library (`knowsBot`), as a proposed app's must (appProposals.js). The gallery also reads the
 * repository's list, for apps new there. What a server read is kept a few minutes; a failing or unreachable file
 * changes nothing; a test copy (APP_ENV test) never reads.
 * @param {object} dependencies
 * @param {Record<string, any>} dependencies.config the app's configuration
 * @param {Record<string, any>} [dependencies.env] the runtime's: APP_ENV
 * @param {{ checkScript: Function, runTests: Function, close: Function }} [dependencies.scriptChecks]
 * @param {typeof fetch} [dependencies.fetch] GitHub's reads; a test's stand-in
 * @param {(message: string, details?: object) => void} dependencies.warn what a refused file says, for the log
 * @param {(slug: string) => boolean} dependencies.knowsBot whether a bot is in the library (D-296), read at call time
 * @param {() => number} [dependencies.now]
 */
export function createAppCatalogue({
  config,
  env = {},
  scriptChecks = scriptChecksWhenNeeded(),
  fetch = globalThis.fetch,
  warn,
  knowsBot,
  now = Date.now
}) {
  // Read once, as the server starts: one that isn't a GitHub repository's address stops it, naming the address, rather
  // than failing every home's list of apps (which asks whether there is one to check) and each read.
  const configured = repositoryOf(config);
  const named = () => (env.APP_ENV === "test" ? null : configured);
  // When each app was last read, and the list; the reads in progress, so one app is read once at a time; the apps whose
  // read has finished at least once, whatever came of it; the apps whose latest read failed (the repository didn't answer,
  // or its file couldn't be read), which Check for updates names.
  const readAt = new Map();
  const reading = new Map();
  const settled = new Set();
  const unread = new Set();
  // The version of each app the checks last refused: read again, it is refused without them (its scripts' tests take
  // seconds), until the repository has another.
  const refused = new Map();

  async function read(url, as = "json") {
    const headers = { accept: as === "json" ? "application/vnd.github+json" : "*/*", "user-agent": "mercbot" };
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${url}`);
    return as === "json" ? response.json() : textUpTo(response, MOST_FILE_BYTES);
  }

  /** One app's file read and, when it is new and sound, taken in. */
  async function readApp(repository, key) {
    const text = await read(`https://raw.githubusercontent.com/${repository.owner}/${repository.name}/${encodeURIComponent(repository.ref)}/templates/${key}.json`, "text");
    if (text === null) return;
    if (text === TOO_LARGE) throw new Error(`templates/${key}.json is larger than ${MOST_FILE_BYTES / 1024} KB`);
    const template = JSON.parse(text);
    if (template?.key !== key) throw new Error(`templates/${key}.json names the app "${template?.key}"`);
    const version = templateVersionOf(template);
    if (version === templateVersionNow(key) || refused.get(key) === version) return;
    const problems = await catalogueProblems([template], scriptChecks, { libraryBots: knowsBot });
    if (problems.length) {
      refused.set(key, version);
      warn(`The ready-made app ${key} in the repository wasn't taken in`, { problems: problems.slice(0, 20) });
      return;
    }
    useTemplate(template);
  }

  /**
   * Reads each of `keys` not read within the last few minutes, or each of them with `again` (Check for updates, D-248);
   * one being read already is waited for. Never throws: what fails stays as it was.
   */
  async function freshen(keys, { again = false } = {}) {
    const repository = named();
    if (!repository) return;
    const due = [...new Set(keys)].filter((key) => KEY.test(String(key || "")) && (again || !(now() - (readAt.get(key) ?? -Infinity) < KEPT_MS)));
    await Promise.all(due.map((key) => {
      if (!reading.has(key)) {
        readAt.set(key, now());
        reading.set(key, readApp(repository, key)
          .then(() => unread.delete(key), (error) => {
            unread.add(key);
            warn(`The ready-made app ${key} couldn't be read`, { error: String(error.message || error) });
          })
          .finally(() => {
            reading.delete(key);
            settled.add(key);
          }));
      }
      return reading.get(key);
    }));
  }

  /**
   * The repository's list of apps, for the gallery: each app new there, or not read lately, freshened. With `again`
   * (Check for updates) the list is read once it is a minute old, not five.
   */
  async function freshenGallery({ again = false } = {}) {
    const repository = named();
    if (!repository || now() - (readAt.get("") ?? -Infinity) < (again ? LIST_CHECKED_MS : KEPT_MS)) return;
    readAt.set("", now());
    try {
      const listed = await read(`https://api.github.com/repos/${repository.owner}/${repository.name}/contents/templates?ref=${encodeURIComponent(repository.ref)}`);
      const keys = (Array.isArray(listed) ? listed : [])
        .map((entry) => /^([a-z][a-z0-9_]{1,39})\.json$/u.exec(String(entry?.name || ""))?.[1])
        .filter(Boolean);
      if (keys.length > MOST_APPS) {
        warn("The ready-made apps' list has more apps than Mercbot reads", { listed: keys.length, read: MOST_APPS });
      }
      await freshen(keys.slice(0, MOST_APPS));
    } catch (error) {
      warn("The ready-made apps' list couldn't be read", { error: String(error.message || error) });
    }
  }

  /** Whether there is a repository to check: none is named, or this is a test copy, which never reads one. */
  const checks = () => Boolean(named());

  /**
   * Check for updates (D-248): reads each of `keys` again now, however recently it was read, and waits for them; the
   * repository's list is read again too, for apps new there, without waiting. Never throws: answers the keys whose read
   * failed, so a repository that didn't answer is never taken for one with nothing new.
   * @param {ReadonlyArray<string>} keys the templates of a home's apps
   * @returns {Promise<string[]>}
   */
  async function check(keys) {
    if (!checks()) return [];
    void freshenGallery({ again: true });
    await freshen(keys, { again: true });
    return [...new Set(keys)].filter((key) => unread.has(key));
  }

  /** Stops the pool its checks ran on, as the server closes. */
  function close() {
    scriptChecks.close();
  }

  /**
   * Whether this server knows the version of `key` it should offer (Has updates): its read from the repository has
   * finished, or none is named. Until then the version here may be only the one Mercbot shipped with, older than the
   * repository's that an app already has (D-221); a failed read leaves the shipped one, which is then the one to offer.
   */
  const known = (key) => !named() || settled.has(key);

  return Object.freeze({
    freshen,
    freshenGallery,
    known,
    checks,
    check,
    close
  });
}
