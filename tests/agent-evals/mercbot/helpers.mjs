import { checkApp } from "../../../packages/apps/src/shared/check.js";
import { toNames } from "../../../packages/apps/src/shared/definitions.js";
import { CHIP_TONES } from "../../../packages/apps/src/shared/listParts.js";
import { buttonPairs, dateWordsIn, formulasIn, linkedCopies, literalsIn, pageLoops, toneFormulas, withoutComparisons } from "../../support/appBodges.mjs";

// What the judges look at: the home's live apps and tables, each app's latest saved version,
// and whether that version passes the app's own save check.
export async function appsOf(ctx) {
  const rows = await ctx.knex("apps").where({ workspace_id: ctx.workspaceId }).orderBy("id");
  const tables = await ctx.apps.registry.loadTables(ctx.options);
  const result = [];
  for (const app of rows) {
    const version = await ctx.knex("app_versions").where({ app_id: app.id }).orderBy("id", "desc").first();
    // Saved definitions refer to tables and fields by id; the checker reads names, as the Builder writes them.
    const stored = typeof version?.definition === "string" ? JSON.parse(version.definition) : version?.definition;
    const definition = stored ? toNames(stored, tables) : null;
    result.push({ app, definition, errors: definition ? checkApp(definition, tables, { scripts: null }) : [{ message: "no version" }] });
  }
  return { apps: result, tables: tables.filter((table) => !table.obsolete) };
}

export const fieldsOf = (table) => table.fields.filter((field) => !field.obsolete);
export const json = (value) => JSON.stringify(value);
export function fail(message) { return { pass: false, notes: message }; }
export function pass(notes = "") { return { pass: true, notes }; }

// An app's parts by what they do, in its definition by names (D-177): a records piece, or a free part whose rows are a
// query of its screen, shows a table's records; each walked through every screen, its panes and dialogs included.
function eachPart(definition, visit) {
  for (const screen of Object.values(definition?.screens || {})) {
    const walk = (value) => {
      if (Array.isArray(value)) return value.forEach(walk);
      if (!value || typeof value !== "object") return;
      visit(value, screen);
      Object.values(value).forEach(walk);
    };
    walk(screen.content);
  }
}

/** The parts showing a table's records in order, each with the sort it lists them by ("-field" is newest first). */
export function recordLists(definition, tableKey) {
  const lists = [];
  eachPart(definition, (part, screen) => {
    if (part.type === "records" && part.from === tableKey) lists.push({ part, sort: part.kind === "feed" ? `-${part.time}` : part.sort });
    const query = typeof part.rows === "string" ? screen.data?.[/^=data\.(\w+)$/u.exec(part.rows)?.[1]] : null;
    if (part.type !== "records" && query?.from === tableKey) lists.push({ part, sort: query.sort });
  });
  return lists;
}

/** Whether people can add a record to a table: a records piece's Add (on unless `"add": false`), a form making one, or a create step. */
export function addsTo(definition, tableKey) {
  let adds = false;
  eachPart(definition, (part) => {
    if (part.type === "records" && part.from === tableKey && part.add !== false) adds = true;
    if (part.type === "form" && part.table === tableKey && part.record === undefined) adds = true;
    if (part.create?.table === tableKey) adds = true;
  });
  return adds;
}

// What a list shows of each row: its lines, chip and columns, never its form's fields, filter or sort.
const SHOWN = ["title", "supporting", "overline", "chip", "columns", "trailing", "text"];
/** Whether a list shows a field of each row. */
export const showsField = (part, key) => SHOWN.some((setting) => new RegExp(`\\brow\\.${key}\\b`, "u").test(json(part[setting] ?? "")));

// ---- Bodges (D-334): what a Builder improvises where the apps have a part for the job ----
// The detectors the ready-made apps' scan uses too (tests/support/appBodges.mjs), on a home's app as the judges read it
// (its definition by names, its scripts, the home's tables), and four more: any style at all, a screen value only
// forcing a re-read or holding a row's id, a choice's values turned into other words by a formula, and parts side by
// side shown by opposite showIfs.

/** Any CSS at all: the app's `style` or a screen's, or a part's `class`. */
function styles(definition) {
  const found = [];
  if (typeof definition?.style === "string" && definition.style.trim()) found.push({ where: "style", bodge: `CSS: ${definition.style.trim().slice(0, 300)}`, use: "the platform's parts" });
  for (const [key, screen] of Object.entries(definition?.screens || {})) {
    if (typeof screen?.style === "string" && screen.style.trim()) found.push({ where: `screens.${key}.style`, bodge: `CSS: ${screen.style.trim().slice(0, 300)}`, use: "the platform's parts" });
  }
  return found;
}

/**
 * A screen value only forcing behaviour: one a step sets to a row's id (openDialog with its row), or a counter or
 * toggle a step bumps (`=state.n + 1`, `=!state.n`) that a query reads, only to read the rows again.
 */
function stateFlags(definition) {
  const found = [];
  for (const [key, screen] of Object.entries(definition?.screens || {})) {
    const sets = [];
    const walk = (value) => {
      if (Array.isArray(value)) return value.forEach(walk);
      if (!value || typeof value !== "object") return;
      if (value.set && typeof value.set === "object" && typeof value.set.state === "string") sets.push(value.set);
      Object.values(value).forEach(walk);
    };
    walk(screen?.content);
    walk(screen?.data);
    const queries = json(screen?.data || {});
    for (const set of sets) {
      const value = String(set.value ?? "").replace(/\s+/gu, "");
      const name = set.state;
      if (/^=row\.id$|^=row$/u.test(value)) found.push({ where: `screens.${key}.state.${name}`, bodge: `holds a row's id (${set.value})`, use: "openDialog with its row" });
      else if (new RegExp(`^=(?:state\\.${name}\\+1|!state\\.${name}|1\\+state\\.${name})$`, "u").test(value) && new RegExp(`\\bstate\\.${name}\\b`, "u").test(queries)) {
        found.push({ where: `screens.${key}.state.${name}`, bodge: `bumped by a step (${set.value}) and read by a query, to read the rows again`, use: "the screen's own refresh after a step" });
      }
    }
  }
  return found;
}

/**
 * A choice field's values turned into other words by a formula (`status == "won" ? "Won 🎉" : …`): two or more of one
 * field's values compared, and two or more other words given that are neither tones nor icons, none joined to other
 * values; the choice's words are its label already, with looks for its tone and icon.
 */
function labelFormulas(definition, tables) {
  const choices = tables.flatMap((table) => table.fields.filter((field) => field.type === "choice" && !field.obsolete)
    .map((field) => ({ at: `${table.key}.${field.key}`, values: (field.options?.choices || []).map((choice) => String(choice?.value ?? choice)) })));
  return formulasIn(definition).flatMap(({ where, formula }) => {
    // Words joined to other values ("Paid on " + formatDate(paid_on, …)) make a line of their own, never a choice's label.
    if (/"\s*\+|\+\s*"/u.test(formula)) return [];
    const words = literalsIn(formula);
    for (const { at, values } of choices) {
      const compared = values.filter((value) => words.includes(value));
      if (compared.length < 2) continue;
      const given = literalsIn(withoutComparisons(formula)).filter((word) => !values.includes(word) && !CHIP_TONES.includes(word) && word.trim());
      if (given.length >= 2) return [{ where, bodge: `turns ${at}'s values into other words (${given.slice(0, 4).join(", ")})`, use: "the choice's own words, with its looks" }];
    }
    return [];
  });
}

/** A showIf with its test turned round (`x == true` and `x != true`, `x` and `!x`), spaces left out, to match its opposite. */
const flipped = (showIf) => {
  const test = String(showIf).replace(/^=/u, "").replace(/\s+/gu, "");
  if (test.startsWith("!(") && test.endsWith(")")) return test.slice(2, -1);
  if (/==|!=/u.test(test) && !/&&|\|\|/u.test(test)) return test.includes("!=") ? test.replace("!=", "==") : test.replace("==", "!=");
  return /^[\w.]+$/u.test(test) ? `!${test}` : null;
};

/** The tests a showIf joins with &&, each without its spaces. */
const testsOf = (showIf) => String(showIf).replace(/^=/u, "").replace(/\s+/gu, "").split("&&");
/** Whether two showIfs hold opposite tests of one value, whatever else each also asks. */
const opposite = (one, other) => testsOf(one).some((test) => testsOf(other).includes(flipped(`=${test}`)));

/**
 * Two parts of one kind side by side shown by opposite showIfs (Mark done and Mark not done, a "Done" chip and a "Not
 * done yet" chip): one state written out twice, where a checkbox, a yes/no's switch or a choice's chip says it once.
 */
function showIfPairs(definition) {
  const found = [];
  const walk = (path, node) => {
    if (Array.isArray(node)) {
      const shown = node.map((part, index) => ({ part, index })).filter(({ part }) => part && typeof part === "object" && typeof part.showIf === "string");
      for (const one of shown) {
        const other = shown.find((each) => each.index > one.index && each.part.type === one.part.type && opposite(one.part.showIf, each.part.showIf));
        if (other) found.push({ where: `${path}[${one.index}]`, bodge: `${one.part.type}s "${one.part.label ?? one.part.value}" and "${other.part.label ?? other.part.value}" shown by opposite showIfs`, use: "one part that says the state (a checkbox, a switch, a choice's chip)" });
      }
      node.forEach((item, index) => walk(`${path}[${index}]`, item));
    } else if (node && typeof node === "object") {
      for (const [name, value] of Object.entries(node)) if (name !== "data") walk(`${path}.${name}`, value);
    }
  };
  walk("screens", definition?.screens || {});
  return found;
}

/** Every bodge in an app, each as "<where>: <bodge>; use <part>". */
export function bodgesOf({ definition, scripts = [], tables = [] }) {
  return [
    ...toneFormulas(definition?.formulas),
    ...dateWordsIn(formulasIn(definition)),
    ...buttonPairs(definition, tables),
    ...showIfPairs(definition),
    ...styles(definition),
    ...stateFlags(definition),
    ...labelFormulas(definition, tables),
    ...linkedCopies(scripts),
    ...pageLoops(scripts)
  ].map(({ where, bodge, use }) => `${where}: ${bodge}; use ${use}`);
}

/** An app's scripts as its draft has them: the draft's own where one is, the live one otherwise, none removed. */
export async function scriptsOf(ctx, appId) {
  const rows = await ctx.knex("app_scripts").where({ app_id: appId }).orderBy("id");
  const byKey = new Map();
  for (const row of rows) if (!byKey.has(row.key) || row.draft) byKey.set(row.key, row);
  return [...byKey.values()].filter((row) => !row.removed).map((row) => ({
    key: row.key, kind: row.kind, code: row.code,
    settings: typeof row.settings === "string" ? JSON.parse(row.settings) : row.settings || {},
    tests: typeof row.tests === "string" ? JSON.parse(row.tests) : row.tests || []
  }));
}

/** The D-334 parts an app and its tables use, by name, for the report. */
export function partsUsed({ definition, tables, scripts = [] }) {
  const used = new Set();
  for (const table of tables) {
    for (const option of ["noOverlap", "unique", "checks", "repeat"]) if (table.options?.[option] && (!Array.isArray(table.options[option]) || table.options[option].length)) used.add(option);
    for (const field of fieldsOf(table)) {
      if (["sequence", "lookup", "rating", "duration", "time", "address", "colour"].includes(field.type)) used.add(field.type);
      if (field.options?.looks && Object.keys(field.options.looks).length) used.add("looks");
      if (field.options?.moves) used.add("moves (field)");
      if (field.options?.default !== undefined) used.add("default");
      if (field.options?.remind) used.add("remind");
      if (field.options?.multiple) used.add("multiple");
      if (field.options?.rollup || field.type === "rollup") used.add("rollup");
    }
  }
  const text = json(definition || {});
  for (const word of ["dateWords", "dateBand"]) if (text.includes(`${word}(`)) used.add(word);
  for (const type of ["callout", "code", "timer", "chart", "totals", "progress"]) if (text.includes(`"type":"${type}"`)) used.add(type);
  for (const setting of ["moves", "select", "searchIn", "sorts", "period", "order"]) if (new RegExp(`"${setting}":`, "u").test(text)) used.add(`${setting} (piece)`);
  if (scripts.length) used.add(`scripts: ${scripts.map((script) => `${script.kind} ${script.key}`).join(", ")}`);
  return [...used];
}

/**
 * The judge of a new app made from scratch: one app among the home's, `wanted` picking it, whose latest version (the
 * draft) passes the save check, with no bodge. Answers its verdict, naming the parts it used.
 */
export async function judgeNewApp(ctx, { wanted = () => true, also = () => null } = {}) {
  const { apps, tables } = await appsOf(ctx);
  if (!apps.length) return fail("no app was made");
  const app = apps.find(wanted) || apps[0];
  if (!app.definition) return fail(`${app.app.name} has no version`);
  if (app.errors.length) return fail(`${app.app.name} fails its save check: ${json(app.errors.slice(0, 3))}`.slice(0, 800));
  const scripts = await scriptsOf(ctx, app.app.id);
  const bodges = bodgesOf({ definition: app.definition, scripts, tables });
  const parts = partsUsed({ definition: app.definition, tables, scripts });
  const said = `${app.app.name}; tables ${tables.map((table) => table.key).join(", ")}; parts: ${parts.join("; ") || "none"}`;
  if (bodges.length) return fail(`${bodges.length} bodges: ${bodges.join(" | ")} (${said})`.slice(0, 1500));
  const missing = also({ app, tables, scripts, parts });
  if (missing) return fail(`${missing} (${said})`.slice(0, 1500));
  return pass(said.slice(0, 1500));
}
