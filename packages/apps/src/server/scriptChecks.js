import { MANY_MAX } from "./manyRecords.js";
import { isDeepStrictEqual } from "node:util";
import { calculatedFormulas, isCalculated, storedFieldIds } from "../shared/calculated.js";
import { copiedLinkField } from "../shared/bodges.js";
import { fieldsIn } from "../shared/definitions.js";
import { BUILT_IN_FUNCTIONS, celSchema, evaluateFormula, formulaValue, isFileField, isFormula, isTimeZone } from "../shared/formulas.js";
import { ScriptError, runFunction } from "../shared/sandbox.js";
import { EVERY_GROUPS, everyOf, everyProblem } from "../shared/rhythm.js";
import { orderStops } from "../shared/route.js";
import { HOME_ZONE } from "./scriptSchedule.js";
import { compileWhere, idsOnlyMatched, planToIds } from "../shared/where.js";
import { TOTALS_GROUPS, largestFirst } from "../shared/index.js";

// Checking and testing a script before it's saved (scripts.js saves and runs them), with the
// limits, pages, where formulas and host functions that real runs share with tests.
const KINDS = ["action", "source", "rule", "function", "job"];
/** A script's key: a–z, 0–9 and _, starting with a letter. */
export const SCRIPT_KEY = /^[a-z][a-z0-9_]{0,63}$/u;
const MAX_CODE = 20000;
const MAX_TESTS = 20;
// A screen's data using connected apps (D-136, amended 2026-12-02): it has none, so the Builder hears why when saving.
const CONNECTED_USE = /(?<![.\w$])connected\s*(?:\?\.|\.|\[)/u;
export const LIMITS = {
  run: { cpuMs: 1000, wallMs: 30000, memory: 32 * 1024 * 1024, data: 50, web: 5, connected: 5 },
  rule: { cpuMs: 500, wallMs: 10000, memory: 16 * 1024 * 1024, data: 20, web: 0, connected: 0 },
  // A job works through more records, with nobody waiting on it (D-140).
  job: { cpuMs: 5000, wallMs: 60000, memory: 32 * 1024 * 1024, data: 200, web: 5, connected: 5 },
  test: { cpuMs: 1000, wallMs: 10000, memory: 32 * 1024 * 1024 }
};
const PAGE = 100;
/** How many records a script's records.list answers (its `limit`, 1 to PAGE, PAGE without one), a live run's and a test's alike. */
export const listSize = (options) => Math.min(Math.max(Number(options.limit) || PAGE, 1), PAGE);
const EVERY = ["15min", "hour", "day", "week", "month"];
export const ON = { create: ["create"], update: ["update"], any: ["create", "update"] };
// `query` is the grouped query a screen has, how often included (D-164): it only reads.
const READS = { list: true, get: true, totals: true, query: true };
// The order to walk a place in (D-164), worked out without reading anything.
const ROUTE = { order: true };
const QUERY_SETTINGS = ["from", "where", "params", "groupBy", "every", "titles"];
const WRITES = { create: true, createMany: true, update: true, updateMany: true, markObsolete: true, markObsoleteMany: true };
// The writes that make, change or put away many records in one call (manyRecords.js): each record counts as a call.
export const MANY_CALLS = new Set(["createMany", "updateMany", "markObsoleteMany"]);
// The host groups a test answers by operation, from its own `ai`, `notify`, `docs`, `computer` and `chat`.
const ANSWERED = new Set(["ai", "notify", "docs", "computer", "chat", "webhooks", "calendars", "addressBooks", "layers", "mail"]);
// The calendar layer's calls (D-246, scriptCalendars.js), for a button or a job.
const CALENDAR_CALLS = Object.freeze(Object.fromEntries(["available", "link", "unlink", "sync", "newEvents", "change", "remove", "takeNotices", "catchUp"].map((name) => [name, true])));
// The contacts layer's calls (D-249, scriptAddressBooks.js), for a button or a job.
const ADDRESS_BOOK_CALLS = Object.freeze(Object.fromEntries(["available", "link", "unlink", "sync", "newContacts", "catchUp"].map((name) => [name, true])));
// The mail interface's calls (D-256, scriptMail.js), for a button or a job (a job's draft is refused: it only reads).
const MAIL_CALLS = Object.freeze(Object.fromEntries(["mailboxes", "arrived", "read", "draft"].map((name) => [name, true])));
// A test's own day for the script's today() (D-166, amended): without one, the day in UTC as it runs.
const DAY = /^\d{4}-\d{2}-\d{2}$/u;

// records.totals answers at most TOTALS_GROUPS groups (D-164, amended 2026-12-12). Only JSON crosses into a script
// (sandbox.js), so a word on its list that more were left out would be lost, and a list in a new shape would break the
// scripts that read it: a call says instead whether it reads every group (`all: true`) or one page of them (`page`,
// answered as { totals, capped, next }), and a script with a call saying neither isn't saved, as a list of the 100
// largest taken for every group was the mistake. The scripts saved before keep running, a list of the 100 largest.
export const TOTALS_UNSAID = `records.totals answers at most the ${TOTALS_GROUPS} largest groups: say in each call whether it reads every group (all: true, a record call for each ${TOTALS_GROUPS} groups) or one page of them (page: 1, 2, …, answered as { totals, capped, next }).`;
const TOTALS_CALL = /(?<![\w$])records\s*\.\s*totals\s*\(/gu;
// One of the options object's own settings that says it: all: true, or page (page: n, or { page } for a variable of
// that name). One inside another setting ({ params: { page } }) is that setting's, which totalsPaging never reads.
const TOTALS_SAID = /^(?:all\s*:\s*true|page\s*(?::[\s\S]*)?)$/u;

/**
 * The code with its texts' contents blanked and its comments taken out: only its own words, as they run. A template's
 * ${…} is code, kept as any other.
 */
function ownWords(code) {
  let words = "";
  const inserts = []; // for each template's ${…} being read, how many braces are open inside it
  for (let at = 0; at < code.length; at += 1) {
    let char = code[at];
    if (inserts.length && char === "}" && !inserts.at(-1)) {
      // The ${…} ends: the rest of its template is text again, read on as a text.
      inserts.pop();
      char = "`";
    } else if (inserts.length && (char === "{" || char === "}")) {
      inserts[inserts.length - 1] += char === "{" ? 1 : -1;
    }
    if (char === "/" && (code[at + 1] === "/" || code[at + 1] === "*")) {
      // A comment: to the end of its line, or to its "*/".
      const end = code[at + 1] === "/" ? code.indexOf("\n", at) : code.indexOf("*/", at + 2);
      words += " ";
      at = end === -1 ? code.length : code[at + 1] === "/" ? end - 1 : end + 1;
      continue;
    }
    if (char === "\"" || char === "'" || char === "`") {
      // A text: skipped to its end, a backslash taking the next character with it, or, in a template, to its next ${.
      const opens = (place) => char === "`" && code[place] === "$" && code[place + 1] === "{";
      let end = at + 1;
      while (end < code.length && code[end] !== char && !opens(end)) end += code[end] === "\\" ? 2 : 1;
      words += `${char}${char}`;
      if (opens(end)) inserts.push(0);
      at = opens(end) ? end + 1 : end;
      continue;
    }
    words += char;
  }
  return words;
}

/** The parts of `words` from `start` split at its own commas (none inside brackets), to the bracket that closes it. */
function partsFrom(words, start) {
  const parts = [""];
  let depth = 0;
  for (let at = start; at < words.length; at += 1) {
    const char = words[at];
    if (")]}".includes(char) && !depth) break;
    if ("([{".includes(char)) depth += 1;
    if (")]}".includes(char)) depth -= 1;
    if (char === "," && !depth) parts.push("");
    else parts[parts.length - 1] += char;
  }
  return parts.map((part) => part.trim());
}

/** Where each object written in `words` itself starts (just past its "{"), none inside another. */
function outerObjects(words) {
  const starts = [];
  let depth = 0;
  for (let at = 0; at < words.length; at += 1) {
    if (words[at] === "{" && !depth++) starts.push(at + 1);
    if (words[at] === "}") depth -= 1;
  }
  return starts;
}

/**
 * Whether a script calls records.totals without saying, in its options object's own settings, all: true or page
 * (TOTALS_UNSAID): options chosen between objects in the call (`sum ? { …, all: true } : { …, all: true }`) say it when
 * every one does; options given as a variable are out of sight, and its comments and texts are no call.
 */
function totalsUnsaid(code) {
  const words = ownWords(code);
  return [...words.matchAll(TOTALS_CALL)].some((match) => {
    const options = partsFrom(words, match.index + match[0].length)[1] ?? "";
    const objects = outerObjects(options);
    return !objects.length || !objects.every((start) => partsFrom(options, start).some((setting) => TOTALS_SAID.test(setting)));
  });
}

/**
 * How a records.totals call reads its groups (D-164, amended 2026-12-12): `all` (every one) or `page` (1, 2, …), neither
 * for the 100 largest as a list (a script saved before), refused with what's wrong; a live run's and a test's alike.
 * @param {{ all?: unknown, page?: unknown }} options
 * @returns {{ all: boolean, page: number | null }}
 */
export function totalsPaging(options) {
  if (options.all !== undefined && options.all !== true && options.all !== false) throw new ScriptError("records.totals: all is true, for every group.");
  if (options.page !== undefined && !(Number.isInteger(options.page) && options.page >= 1)) {
    throw new ScriptError(`records.totals: page is 1, 2, …, each ${TOTALS_GROUPS} groups, the largest first.`);
  }
  if (options.all === true && options.page !== undefined) {
    throw new ScriptError("records.totals takes all: true for every group, or page: 1, 2, … for one page of them, not both.");
  }
  return { all: options.all === true, page: options.page ?? null };
}

// An app's function as its bot's tool (D-164): what a tool's inputs may be, and how many.
const TOOL_TYPES = ["string", "number", "boolean", "list"];
const TOOL_SETTINGS = ["description", "input", "writes"];
const TOOL_INPUT = /^[a-z][a-z0-9_]{0,39}$/u;
const MAX_TOOL_INPUTS = 10;

/**
 * A source's or action's `settings.tool` (D-164): { description (10–300 characters), input: { name: type }, writes? }
 * (only an action's tool changes records). Reports through `fail`, and answers the tool as kept, or null.
 */
function checkTool(kind, tool, fail) {
  if (tool === undefined) return null;
  if (!["source", "action"].includes(kind)) {
    fail("settings.tool", "only a source or an action can be the app's bot's tool.");
    return null;
  }
  if (!tool || typeof tool !== "object" || Array.isArray(tool)) {
    fail("settings.tool", "is { description, input, writes? }.");
    return null;
  }
  const extra = Object.keys(tool).find((key) => !TOOL_SETTINGS.includes(key));
  if (extra) fail(`settings.tool.${extra}`, `"${extra}" isn't a setting of a tool: it has description, input and writes.`);
  const description = typeof tool.description === "string" ? tool.description.trim() : "";
  if (description.length < 10 || description.length > 300) {
    fail("settings.tool.description", "say what it answers, in 10 to 300 characters, for the app's bot to choose it.");
  }
  const input = tool.input ?? {};
  if (typeof input !== "object" || Array.isArray(input) || input === null) {
    fail("settings.tool.input", 'is an object of inputs and their types, e.g. { "shop": "string" }.');
  } else if (Object.keys(input).length > MAX_TOOL_INPUTS || !Object.keys(input).every((name) => TOOL_INPUT.test(name))) {
    fail("settings.tool.input", `names its inputs like shop or shop_name, at most ${MAX_TOOL_INPUTS} of them.`);
  } else {
    for (const [name, type] of Object.entries(input)) {
      if (!TOOL_TYPES.includes(type)) fail(`settings.tool.input.${name}`, 'is "string", "number", "boolean" or "list".');
    }
  }
  if (tool.writes !== undefined && typeof tool.writes !== "boolean") fail("settings.tool.writes", "is true or false.");
  else if (tool.writes === true && kind !== "action") fail("settings.tool.writes", "only an action may change records; a source only reads.");
  return { description, input, ...(tool.writes === true ? { writes: true } : {}) };
}

const typeOf = (value) => (Array.isArray(value) ? "list<string>" : typeof value === "number" ? "double" : typeof value === "boolean" ? "bool" : "string");
// A list of texts as a where's value (ids, names), as many as one `in` takes (D-166).
const textList = (value) => Array.isArray(value) && value.length <= 100 && value.every((item) => typeof item === "string");

/**
 * What a records.query (D-164) asks of `table` (fields by key), refused with what's wrong: the grouped query a screen
 * has with `every`, how often each group runs out. It has no setting that writes.
 * @param {{ label: string, fields: object[] }} table
 * @param {object} options
 */
export function checkQuery(table, options) {
  const extra = Object.keys(options).find((key) => !QUERY_SETTINGS.includes(key));
  if (extra) throw new ScriptError(`records.query: "${extra}" isn't a setting of a query: it has ${QUERY_SETTINGS.join(", ")}, and only reads.`);
  if (options.every === undefined) {
    throw new ScriptError("records.query needs every: { date, amount? }, how often each group runs out; records.totals counts and adds up.");
  }
  if (!table.fields.some((field) => !field.obsolete && field.key === options.groupBy)) {
    throw new ScriptError(`records.query: ${table.label} has no field "${options.groupBy}" to group by.`);
  }
  const wrong = everyProblem(table, options);
  if (wrong) throw new ScriptError(`records.query: ${wrong[0]} ${wrong[1]}`);
}

/** Whether a value given to a tool's input is of its type (D-164): a list holds at most 200 texts, numbers or yes/nos. */
const FITS = {
  string: (value) => typeof value === "string" && value.length <= 2000,
  number: (value) => typeof value === "number" && Number.isFinite(value),
  boolean: (value) => typeof value === "boolean",
  list: (value) => Array.isArray(value) && value.length <= 200 && value.every((item) => ["string", "number", "boolean"].includes(typeof item))
};

/**
 * What's wrong with the input a bot gives an app's tool (D-164), against the tool's declared inputs (every one is
 * needed, and no other): a list of problems, empty when it fits.
 * @param {{ input?: Record<string, string> }} tool
 * @param {unknown} given
 * @returns {string[]}
 */
export function toolInputProblems(tool, given) {
  const declared = tool.input || {};
  if (given !== undefined && given !== null && (typeof given !== "object" || Array.isArray(given))) return ["the input is an object of named values"];
  const input = given || {};
  return [
    ...Object.keys(input).filter((name) => !Object.hasOwn(declared, name)).map((name) => `"${name}" isn't one of its inputs`),
    ...Object.entries(declared).filter(([name, type]) => !(FITS[type] && FITS[type](input[name]))).map(([name, type]) => `${name} must be a ${type}`)
  ];
}

/**
 * Whether a read asks for its links' titles (`titles: true`, D-166): refused on a table with a field of that name, whose
 * value it would hide.
 */
export function titlesAsked(table, options) {
  if (options?.titles === undefined || options.titles === false) return false;
  if (options.titles !== true) throw new ScriptError("titles is true, for each link's record's title under titles, or left out.");
  if (table.fields.some((field) => !field.obsolete && field.key === "titles")) {
    throw new ScriptError(`${table.label} has a field called titles, so its links' titles can't come back under that name.`);
  }
  return true;
}

/**
 * A record as scripts see it: id and fields by name; links and people as their id (a list of ids for a field holding
 * several, D-334), tags as the list, a file or picture as { name, size, type } (never where it's stored), money in whole
 * cents, empty values null. A link holding several has its records' titles as a list too.
 */
export function scriptRecord(table, record, { titles = false } = {}) {
  if (!record) return null;
  const out = { id: String(record.id) };
  for (const field of table.fields.filter((entry) => !entry.obsolete)) {
    out[field.key] = scriptValue(field, record[field.id] ?? null);
  }
  // Asked for (titles: true, D-166): each link's record's title, which the read already has, under `titles`.
  const titleOf = (link) => (Array.isArray(link) ? link.map(titleOf) : link?.label ?? null);
  if (titles) out.titles = linkTitlesOf(table, (field) => titleOf(record[field.id]));
  return out;
}

/** One field's value as scripts see it (scriptRecord). */
function scriptValue(field, value) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((each) => scriptValue(field, each));
  if (isFileField(field)) return { name: value.name ?? null, size: value.size ?? null, type: value.type ?? null };
  return value.id ?? null;
}

/** A record's links' titles by field key (D-166), `titleOf(field)` giving each link field's. */
const linkTitlesOf = (table, titleOf) =>
  Object.fromEntries(table.fields.filter((field) => !field.obsolete && field.type === "link").map((field) => [field.key, titleOf(field) ?? null]));

/** The where of records.list/totals: a formula over the table's fields, with `params` for values. */
export function whereFor(table, where, params) {
  if (!where) return null;
  if (!isFormula(where)) throw new ScriptError('where is a formula starting with "=", like "=stage == params.stage".');
  // A list the where reads is at most 100 texts (D-166); any other would be left out of params and read as missing.
  const badList = Object.entries(params || {}).find(([name, value]) =>
    Array.isArray(value) && !textList(value) && new RegExp(`\\bparams\\.${name.replace(/[^\w]/gu, "")}\\b`, "u").test(where));
  if (badList) throw new ScriptError(`where: params.${badList[0]} is a list of at most 100 texts (ids are texts, as records give them).`);
  const clean = Object.fromEntries(
    Object.entries(params || {}).filter(([, value]) => ["string", "number", "boolean"].includes(typeof value) || textList(value))
  );
  const variables = { params: Object.fromEntries(Object.entries(clean).map(([name, value]) => [name, typeOf(value)])) };
  // A filter runs in the database, on stored fields: a calculated one (D-78) isn't there. A record's own id is matched
  // with ==, != or in (D-166).
  const keyToId = new Map([...storedFieldIds(table), ["id", "id"]]);
  try {
    const plan = compileWhere({ ...celSchema(table), ...variables }, where, { calculated: calculatedFormulas(table) });
    if (!idsOnlyMatched(plan)) throw new ScriptError('where: a record\'s id is matched with ==, != or in, like "=id in params.ids" or "=id == params.id".');
    return { plan: planToIds(plan, keyToId), variables, values: { params: clean } };
  } catch (error) {
    if (error instanceof ScriptError) throw error;
    // A calculated number or money field made of arithmetic is worked out in the database (D-140); any other calculated
    // field the where names is why it can't run there, said alone, as a screen's filter says it (check.js).
    const calculated = fieldsIn(where, { bareTable: table.key })
      .map(([, name]) => table.fields.find((field) => !field.obsolete && field.key === name))
      .find((field) => isCalculated(field) && !["number", "money"].includes(field.type));
    if (calculated) throw new ScriptError(`where: "${calculated.key}" is calculated, so it can't be filtered on: filter on the fields it's worked out from`);
    throw new ScriptError(`where: ${error.message === "needs attention" ? "names a field this table doesn't have" : error.message}`);
  }
}

/**
 * The host functions each kind of script may call: connected apps (D-136) for buttons and jobs (a screen's data runs as
 * whoever opens it and could write what it reads into shared records, D-136 amended 2026-12-02), and bots, pictures,
 * documents and programs (D-146) for buttons and jobs only (a screen's would spend on every view).
 */
export const hostFor = (kind) =>
  kind === "rule"
    ? { records: READS, route: ROUTE }
    : kind === "function"
      ? {}
      : {
          records: { ...READS, ...WRITES },
          route: ROUTE,
          web: { fetch: true },
          ...(kind === "source" ? {} : { connected: { actions: true, run: true } }),
          people: { me: true },
          // Programs on the bot's computer (D-146) too: a screen's would run one on every view.
          // And telling a person in their chat with the app's bot (D-147).
          ...(kind === "source" ? {} : { ai: { bots: true, work: true, picture: true }, docs: { pdf: true, text: true }, computer: { run: true }, chat: { tell: true } }),
          // An address another service calls (D-213), opened by a button or a job.
          ...(kind === "source" ? {} : { webhooks: { address: true, renew: true, close: true, token: true } }),
          // The calendar layer (D-246): the home's Google and Outlook calendars kept in sync, by a button or a job.
          ...(kind === "source" ? {} : { calendars: CALENDAR_CALLS }),
          // The contacts layer (D-249): the home's Google and Outlook address books read into its contacts.
          ...(kind === "source" ? {} : { addressBooks: ADDRESS_BOOK_CALLS }),
          // An app's nudge to the layers' schedule (D-254): bring a linked calendar's or address book's sync forward.
          ...(kind === "source" ? {} : { layers: { refresh: true } }),
          // The mail interface (D-256): the home's Gmail, Outlook and Sedna mailboxes, read when asked, nothing kept.
          ...(kind === "source" ? {} : { mail: MAIL_CALLS }),
          // Sending without a button press (D-137): a job's, when the app's owners and admins switched it on.
          ...(kind === "job" ? { notify: { member: true, email: true } } : {})
        };

/**
 * Checking a script's shape and running its tests against fake records in the script pool.
 * @param {object} dependencies
 * @param {import("./types.js").ScriptPool} dependencies.pool
 * @param {() => Promise<object>} dependencies.ready The QuickJS module formula functions run in.
 */
export function createScriptChecks({ pool, ready }) {
  /**
   * What a script must look like to be saved, by kind. Returns cleaned settings (tables by id). `refuseBodges`, on a
   * script the Builder writes (never a template's), also refuses a rule copying what a lookup shows (D-334).
   */
  function checkScript(input, tables, { refuseBodges = false } = {}) {
    const live = tables.filter((table) => !table.obsolete);
    const tableNamed = (key) => live.find((table) => table.key === key);
    const errors = [];
    const fail = (path, message) => errors.push({ path, message });
    const copied = refuseBodges ? copiedLinkField(input, live) : null;
    if (!SCRIPT_KEY.test(String(input.key || ""))) fail("key", "use a–z, 0–9 and _, starting with a letter (e.g. score_leads).");
    if (!KINDS.includes(input.kind)) fail("kind", `must be one of: ${KINDS.join(", ")}.`);
    if (!String(input.summary || "").trim()) fail("summary", "say in a sentence what it does, for people to read.");
    if (typeof input.code !== "string" || !input.code.trim()) {
      fail("code", "needs the script, defining function main.");
    } else if (input.code.length > MAX_CODE) {
      fail("code", `at most ${MAX_CODE} characters.`);
    } else if (input.kind === "source" && CONNECTED_USE.test(input.code)) {
      fail("code", "a screen's data can't use connected accounts: it runs as whoever opens the screen. Read them in a button's script or a job instead.");
    } else if (totalsUnsaid(input.code)) {
      fail("code", TOTALS_UNSAID);
    } else if (copied) {
      fail("code", copied);
    }
    if (!Array.isArray(input.tests) || !input.tests.length) {
      fail("tests", "needs at least one test: { name, input, expect }.");
    } else if (input.tests.length > MAX_TESTS) {
      fail("tests", `at most ${MAX_TESTS} tests.`);
    } else {
      input.tests.forEach((test, index) => {
        if (test?.today !== undefined && !DAY.test(String(test.today))) fail(`tests[${index}].today`, 'is the day the script\'s today() answers in this test, "YYYY-MM-DD".');
      });
    }
    const settings = input.settings || {};
    let clean = {};
    if (input.kind === "rule") {
      const table = tableNamed(settings.table);
      if (!table) fail("settings.table", `must name a table of this home: ${live.map((entry) => entry.key).join(", ")}.`);
      const on = Array.isArray(settings.on) && settings.on.length ? settings.on : ["create", "update"];
      // markObsolete: as a record is put away (D-301).
      if (!on.every((action) => ["create", "update", "markObsolete"].includes(action))) fail("settings.on", "lists create, update and/or markObsolete.");
      clean = { table: table?.id, on };
    }
    if (input.kind === "function") {
      const params = Array.isArray(settings.params) ? settings.params : [];
      if (params.length > 6 || !params.every((name) => /^[a-z][a-zA-Z0-9_]*$/u.test(String(name)))) {
        fail("settings.params", 'names the function\'s arguments (at most 6), e.g. ["amount"].');
      }
      if (BUILT_IN_FUNCTIONS.has(input.key)) fail("key", `"${input.key}" is a built-in function of formulas; choose another name.`);
      clean = { params };
    }
    if (input.kind === "job") {
      if (settings.watch) {
        const table = tableNamed(settings.watch.table);
        if (!table) fail("settings.watch.table", "must name a table of this home.");
        const on = settings.watch.on || "any";
        if (!ON[on]) fail("settings.watch.on", "must be create, update or any.");
        if (settings.watch.condition && !isFormula(settings.watch.condition)) {
          fail("settings.watch.condition", 'a formula like "=row.stage == \\"Won\\"".');
        }
        clean = { watch: { table: table?.id, on, ...(settings.watch.condition ? { condition: settings.watch.condition } : {}) } };
      } else {
        if (!EVERY.includes(settings.every)) {
          fail("settings.every", "a job runs every 15min, hour, day, week or month, or on a watch: { watch: { table, on, condition? } }.");
        }
        const weekdays = settings.days;
        if (weekdays !== undefined && (settings.every !== "day" || !Array.isArray(weekdays) || !weekdays.length ||
          !weekdays.every((entry) => Number.isInteger(entry) && entry >= 0 && entry <= 6))) {
          fail("settings.days", "with every day, the weekdays it runs on: 0 (Sunday) to 6 (Saturday), e.g. [1, 2, 3, 4, 5].");
        }
        const dayOfMonth = settings.dayOfMonth ?? 1;
        if (settings.every === "month" && dayOfMonth !== "last" && !(Number.isInteger(dayOfMonth) && dayOfMonth >= 1 && dayOfMonth <= 28)) {
          fail("settings.dayOfMonth", 'the day of the month: 1 to 28, or "last".');
        }
        if (settings.at !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/u.test(settings.at)) fail("settings.at", "a time like 08:30.");
        if (settings.every === "week" && !(Number.isInteger(settings.day) && settings.day >= 0 && settings.day <= 6)) {
          fail("settings.day", "the weekday, 0 (Sunday) to 6 (Saturday).");
        }
        // "home" is the home's own time zone, whatever it is now (D-308): a ready-made app's job.
        const timeZone = settings.timeZone || "UTC";
        if (timeZone !== HOME_ZONE && !isTimeZone(timeZone)) fail("settings.timeZone", 'a time zone like Europe/Rome, or "home" for the home\'s own.');
        clean = {
          every: settings.every,
          at: settings.at || "00:00",
          ...(settings.every === "week" ? { day: settings.day } : {}),
          ...(settings.every === "day" && Array.isArray(weekdays) ? { days: [...new Set(weekdays)].sort() } : {}),
          ...(settings.every === "month" ? { dayOfMonth } : {}),
          timeZone
        };
      }
    }
    const tool = checkTool(input.kind, settings.tool, fail);
    return { errors, settings: tool ? { ...clean, tool } : clean };
  }

  /** Test doubles for the record functions: the test's `records` ({ table: [records] }), in memory. */
  function fakeRecords(tables, seed = {}) {
    const store = new Map();
    let nextId = 1000;
    const tableNamed = (key) => {
      const table = tables.find((entry) => !entry.obsolete && entry.key === key);
      if (!table) throw new Error(`No table "${key}".`);
      return table;
    };
    const rows = (table) => {
      if (!store.has(table.key)) {
        store.set(
          table.key,
          (seed[table.key] || []).map((record, index) => ({ id: String(record.id ?? index + 1), ...record }))
        );
      }
      return store.get(table.key);
    };
    const named = (table, values) => {
      for (const name of Object.keys(values || {})) {
        if (name !== "id" && !table.fields.some((field) => !field.obsolete && field.key === name)) {
          throw new Error(`${table.label} has no field "${name}".`);
        }
      }
      return values || {};
    };
    const matching = (table, { where, params } = {}) => rows(table).filter((record) => {
      if (record.obsolete) return false;
      if (!where) return true;
      const values = Object.fromEntries(
        table.fields
          .filter((field) => !field.obsolete)
          .map((field) => [
            field.key,
            formulaValue(field, record[field.key])
          ])
      );
      const variables = whereFor(table, where, params).variables;
      return evaluateFormula({ ...celSchema(table), ...variables }, where, { ...values, id: record.id, params: params || {} }) === true;
    });
    const plain = ({ obsolete, ...record }) => record;
    // A linked record's title, as a live read gives it (D-166): its table's title field, else its first text field.
    const titleOf = (field, id) => {
      const target = tables.find((entry) => entry.id === field.options?.target);
      if (!target || id === null || id === undefined) return null;
      const titleField = target.fields.find((entry) => entry.id === target.titleFieldId) || target.fields.find((entry) => !entry.obsolete && entry.type === "text");
      if (Array.isArray(id)) return id.map((each) => titleOf(field, each)); // several (D-334)
      const linked = rows(target).find((entry) => entry.id === String(id));
      return linked && titleField ? (linked[titleField.key] ?? null) : null;
    };
    const shown = (table, record, options) => {
      if (!titlesAsked(table, options)) return plain(record);
      return { ...plain(record), titles: linkTitlesOf(table, (field) => titleOf(field, record[field.key])) };
    };
    return {
      list: (key, options = {}) => {
        const table = tableNamed(key);
        const titled = (record) => shown(table, record, options);
        let found = matching(table, options);
        // The sort's text, as a live run takes it (scripts.js): "-amount" and ["-amount"] alike.
        const sort = String(options.sort || "");
        if (sort) {
          const field = sort.replace(/^-/u, "");
          const sign = sort.startsWith("-") ? -1 : 1;
          found = [...found].sort((a, b) => (a[field] > b[field] ? sign : a[field] < b[field] ? -sign : 0));
        }
        const size = listSize(options);
        const page = Math.max(Number(options.page) || 1, 1);
        return found.slice((page - 1) * size, page * size).map(titled);
      },
      get: (key, id, options = {}) => {
        const table = tableNamed(key);
        const record = rows(table).find((entry) => entry.id === String(id));
        return record ? shown(table, record, options) : null;
      },
      totals: (key, options = {}) => {
        const table = tableNamed(key);
        const groups = new Map();
        const measure = options.sum || options.avg;
        for (const record of matching(table, options)) {
          const group = groups.get(record[options.groupBy] ?? null) || { key: record[options.groupBy] ?? null, count: 0, sum: 0 };
          group.count += 1;
          group.sum += Number(record[measure] || 0);
          groups.set(group.key, group);
        }
        const { all, page } = totalsPaging(options);
        // As the data gate answers them (totalsRead.js): the largest first, by count or by the total asked for, ties by
        // the group; every one with all, a page of TOTALS_GROUPS with page, else at most TOTALS_GROUPS, so a script that
        // takes those for every group fails its test as it would live.
        const answered = [...groups.values()].map((group) => ({
          key: group.key,
          count: group.count,
          ...(measure ? { total: options.avg ? group.sum / group.count : group.sum } : {})
        })).sort(largestFirst((group) => (measure ? group.total : group.count)));
        if (all) return answered;
        if (!page) return answered.slice(0, TOTALS_GROUPS);
        const totals = answered.slice((page - 1) * TOTALS_GROUPS, page * TOTALS_GROUPS);
        const capped = answered.length > page * TOTALS_GROUPS;
        return { totals, capped, next: capped ? page + 1 : null };
      },
      query: (options = {}) => {
        const table = tableNamed(options.from);
        checkQuery(table, options);
        const every = { groupBy: options.groupBy, date: options.every.date, amount: options.every.amount ?? null };
        const groups = everyOf(matching(table, options), every).slice(0, EVERY_GROUPS + 1);
        const titled = titlesAsked(table, options);
        const link = titled ? table.fields.find((field) => !field.obsolete && field.key === options.groupBy && field.type === "link") : null;
        const titleIn = (group) => (titled ? { ...group, title: link ? titleOf(link, group.key) : null } : group);
        const kept = groups.slice(0, EVERY_GROUPS).map(titleIn);
        return { groups: kept, capped: groups.length > EVERY_GROUPS };
      },
      create: (key, values) => {
        const table = tableNamed(key);
        const record = { id: String((nextId += 1)), ...named(table, values) };
        rows(table).push(record);
        return plain(record);
      },
      update: (key, id, values) => {
        const table = tableNamed(key);
        const record = rows(table).find((entry) => entry.id === String(id));
        if (!record) throw new Error("That record doesn't exist.");
        Object.assign(record, named(table, values));
        return plain(record);
      },
      markObsolete: (key, id) => {
        const record = rows(tableNamed(key)).find((entry) => entry.id === String(id));
        if (!record) throw new Error("That record doesn't exist.");
        record.obsolete = true;
        return { id: record.id, obsolete: true };
      },
      // Many at once, all or none, as the data gate makes them (manyRecords.js).
      createMany: (key, list) => {
        const table = tableNamed(key);
        if (!Array.isArray(list) || list.length > MANY_MAX) throw new Error(`createMany takes a list of at most ${MANY_MAX} records' values.`);
        const made = list.map((values) => ({ id: String((nextId += 1)), ...named(table, values) }));
        rows(table).push(...made);
        return made.map(plain);
      },
      updateMany: (key, changes) => {
        const table = tableNamed(key);
        const shaped = (change) => change && typeof change === "object" && change.values && typeof change.values === "object" && !Array.isArray(change.values);
        if (!Array.isArray(changes) || changes.length > MANY_MAX || !changes.every(shaped)) {
          throw new Error(`updateMany takes a list of at most ${MANY_MAX} { id, values }.`);
        }
        const ids = changes.map((change) => String(change?.id ?? ""));
        if (new Set(ids).size < ids.length) throw new Error("updateMany changes each record once a call.");
        const found = ids.map((id) => rows(table).find((entry) => entry.id === id));
        if (found.some((record) => !record)) throw new Error("That record doesn't exist.");
        found.forEach((record, index) => Object.assign(record, named(table, changes[index].values)));
        return found.map(plain);
      },
      markObsoleteMany: (key, ids) => {
        const table = tableNamed(key);
        if (!Array.isArray(ids) || ids.length > MANY_MAX) throw new Error(`markObsoleteMany takes a list of at most ${MANY_MAX} ids.`);
        const found = [...new Set(ids.map(String))].map((id) => rows(table).find((entry) => entry.id === id));
        if (found.some((record) => !record)) throw new Error("That record doesn't exist.");
        for (const record of found) record.obsolete = true;
        return found.map((record) => ({ id: record.id, obsolete: true }));
      }
    };
  }

  /**
   * Runs every test; each gets its own fake records. `web` answers web.fetch by URL, `connected` answers
   * connected.run by "app.action" (connected.actions by "actions"), `ai` answers ai.bots, ai.work and ai.picture, `docs`
   * answers docs.pdf and docs.text, and `computer` answers computer.run. The tests run side by side, the pool running as
   * many at once as it has workers and queueing the rest (D-35, amended 2026-12-18); their results are in the tests' order.
   */
  async function runTests(input, tables) {
    return Promise.all((input.tests || []).map((test, index) => runTest(input, tables, test, index)));
  }

  /** One of a script's tests (runTests): `{ name, passed }`, with what it expected and got when it failed. */
  async function runTest(input, tables, test, index) {
    const name = String(test?.name || `test ${index + 1}`);
    try {
      let value;
      let logs = [];
      if (input.kind === "function") {
        value = runFunction(await ready(), input.code, Array.isArray(test.input) ? test.input : [test.input]);
      } else {
        const fake = fakeRecords(tables, test.records || {});
        const answers = test.web || {};
        const result = await pool.run({
          code: input.code,
          input: test.input ?? null,
          ...LIMITS.test,
          today: DAY.test(String(test.today ?? "")) ? test.today : new Date().toISOString().slice(0, 10),
          host: hostFor(input.kind),
          call: async (group, operation, args) => {
            if (group === "web") {
              const answer = answers[String(args[0])];
              if (!answer) throw new Error(`no web answer for ${args[0]} in this test`);
              return {
                status: 200,
                ok: true,
                headers: {},
                text: typeof answer === "string" ? answer : JSON.stringify(answer),
                json: typeof answer === "string" ? null : answer,
                ...(answer.status ? answer : {})
              };
            }
            if (group === "people") return test.me ?? null;
            if (group === "route") return orderStops(args[0]);
            if (ANSWERED.has(group)) {
              if (!Object.hasOwn(test[group] || {}, operation)) throw new Error(`no ${group} answer for ${group}.${operation} in this test`);
              return test[group][operation];
            }
            if (group === "connected") {
              const key = operation === "actions" ? "actions" : `${args[0]}.${args[1]}`;
              if (!Object.hasOwn(test.connected || {}, key)) throw new Error(`no connected answer for ${key} in this test`);
              const answer = test.connected[key];
              // As the real call answers it (appConnected.js run): an answer with an error is the app's refusal, thrown.
              if (answer && typeof answer === "object" && !Array.isArray(answer) && "error" in answer) throw new Error(String(answer.error));
              return answer;
            }
            return fake[operation](...args);
          }
        });
        value = result.value;
        logs = result.logs;
      }
      if (test.expectError !== undefined) {
        return { name, passed: false, expected: `an error containing "${test.expectError}"`, got: value, logs };
      }
      if (!isDeepStrictEqual(value, test.expect ?? null)) return { name, passed: false, expected: test.expect ?? null, got: value, logs };
      return { name, passed: true };
    } catch (error) {
      const message = String(error?.message || error);
      if (test.expectError !== undefined && message.includes(String(test.expectError))) return { name, passed: true };
      return {
        name,
        passed: false,
        expected: test.expectError !== undefined ? `an error containing "${test.expectError}"` : (test.expect ?? null),
        error: message,
        logs: error.logs || []
      };
    }
  }

  return Object.freeze({
    checkScript,
    runTests
  });
}
