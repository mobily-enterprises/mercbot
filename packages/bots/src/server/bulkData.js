import { parse } from "csv-parse/sync";
import { stringify } from "csv-stringify/sync";
import {
  NeedsAttention,
  PAGE_MAX,
  accessOf,
  calculatedFormulas,
  celSchema,
  checkCalculated,
  compileWhere,
  fieldByNames,
  idsOnlyMatched,
  isCalculated,
  isPersonal,
  isRollup,
  levelWords,
  matchColumns,
  noOverlapByNames,
  planToIds,
  refersToRemovedField,
  rollupByNames,
  tableChecksByNames,
  rowsFromSheet,
  storedFieldIds,
  toCell
} from "@local/apps/shared";
import { listInWords } from "@local/account/list-in-words";

// A bot's bulk actions on a table (D-183): export its records as a CSV, import a CSV's rows as new records, and change
// many records from a CSV with an id column. One set of operations on CSV text, which the bot's tools (appTools.js) and
// its commands' `mercbot-data` (commandTools.js) both use, through the data gate as the bot: the person's access,
// every row checked before any is written, and each change audited.
export const BULK_LIMITS = Object.freeze({
  // The most records one export reads: past it, the bot is told to filter, never given a part as if it were all.
  exportRows: 50000,
  // The most CSV text one import or change takes.
  csvBytes: 10 * 1024 * 1024,
  // The most rows one command's `mercbot-data` writes (commandTools.js), so a script in a loop can't flood a table.
  commandRows: 20000
});
const YES = new Set(["yes", "y", "true", "1"]);

// A spreadsheet runs a CSV cell that starts with =, +, -, @, a tab or a carriage return as a formula (CSV injection): a
// record's text, which members, bots and a public form's visitors write, could then open a link carrying the sheet's
// other cells, or run a command, on the computer of whoever opens the export. An export writes such a text after a ',
// as spreadsheets mark text, and an import reads it back without, as the Data tab's files do (src/components/apps/sheets.js).
const FORMULA_START = /^[=+\-@\t\r]/u;
const csvCell = (cell) => (typeof cell === "string" && FORMULA_START.test(cell) ? `'${cell}` : cell);
const fromCsvCell = (cell) => (typeof cell === "string" && cell.startsWith("'") && FORMULA_START.test(cell.slice(1)) ? cell.slice(1) : cell);
const cellName = (cell) => String(cell ?? "").trim().toLowerCase();
/** Whether a CSV cell says yes ("yes", "y", "true" or "1", any case). */
export const yesCell = (cell) => YES.has(cellName(cell));

/** A refusal of a bulk action, in the bot's words; `status` is the HTTP status a command's request answers with. */
export class BulkError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/**
 * What data_tables says of a table the person a bot works for may not open (D-138): whom it's kept for, and that the
 * home's owner gives access ("The bills are private to the home's owners and admins. Ask Tony.").
 */
const closedNote = (table) => {
  const { read, people } = accessOf(table);
  return `Private to the home's ${levelWords(read, people)}, so the person you work for may not open it: say so, and suggest they ask ` +
    "the home's owner (or an admin) for access. Never make another table for it.";
};

/**
 * The gate ctx a bot works in, as `ctx()`: the bot as the actor (its name read once), the turn's call options, and where
 * it works (`via`: a chat, else a watch run or a button's task), for the audit; and `actor()` alone. In a chat it
 * carries `chatReaders`, everyone who can open it (records.directory.chatReaders): what the bot finds there they all
 * read, so the gate reaches a private table only when every one of them may read it (D-112, D-138, tableGuard.js),
 * whoever the bot works for; without a chat, the person's own access is the rule.
 * @param {object} turn
 * @param {import("./types.js").BotDirectory} turn.directory
 * @param {import("./types.js").CallOptions} turn.call
 * @param {string} turn.botId
 * @param {{ kind: string } | null} [turn.via]
 * @param {(() => Promise<Array<{ person: string, role: string }> | null>) | null} [turn.chatReaders]
 */
export function botGateCtx({ directory, call, botId, via = null, chatReaders = null }) {
  let actorCache = null;
  async function actor() {
    actorCache ??= await directory.findBot(String(botId), call)
      .then((bot) => ({ type: "bot", id: String(botId), name: bot?.name || "A bot" }));
    return actorCache;
  }
  const ctx = async () => ({
    options: call,
    actor: await actor(),
    via: via || { kind: "chat", botId: String(botId) },
    ...(chatReaders ? { chatReaders } : {})
  });
  return Object.freeze({
    actor,
    ctx
  });
}

/** A calculated field (D-78) among the given names, which a filter or sort can't use: the database doesn't hold it. */
export const calculatedNamed = (table, names) =>
  names.find((name) => isCalculated(table.fields.find((field) => !field.obsolete && field.key === name)));

/**
 * A filter over field names (`status == "Won"`) as the gate's `where`, or `{ error }` in the bot's words: a calculated
 * field, or a field that doesn't exist. A record's own id is matched with ==, != or in, as scripts' wheres match it (D-166).
 */
export function wherePlan(table, where) {
  try {
    const plan = compileWhere({ ...celSchema(table), state: {}, params: {} }, `=${where}`, { calculated: calculatedFormulas(table) });
    if (!idsOnlyMatched(plan)) return { error: 'A record\'s id is matched with ==, != or in, like id in ["12", "15"] or id == "12".' };
    return {
      plan: {
        plan: planToIds(plan, new Map([...storedFieldIds(table), ["id", "id"]])),
        variables: { state: {}, params: {} },
        values: { state: {}, params: {} }
      }
    };
  } catch (error) {
    if (!(error instanceof NeedsAttention)) return { error: error.message };
    const calculated = calculatedNamed(table, [...where.matchAll(/[a-z][a-z0-9_]*/gu)].map(([word]) => word));
    if (calculated) return { error: `"${calculated}" is calculated, so it can't be filtered on: filter on the fields it's worked out from.` };
    // Named as a sort by a field the table hasn't is (appTools.js dataQuery): that field, and the ones it may filter on.
    const filterable = [...storedFieldIds(table).keys()];
    const listed = listInWords(filterable, "or") || "none";
    const unknown = unknownField(where, new Set([...filterable, "id"]));
    return {
      error: unknown
        ? `${table.key} has no field "${unknown}" to filter on. Filter on one of ${listed}.`
        : `The filter names a field ${table.key} doesn't have. Filter on one of ${listed}.`
    };
  }
}

/** The first name in a filter that isn't one of `known`: never a word in quotes, a function or method, or a CEL word. */
function unknownField(where, known) {
  const code = String(where).replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/gu, "\"\"");
  const words = [...code.matchAll(/(?<![.\w])([A-Za-z_][A-Za-z0-9_]*)\b(?!\s*\()/gu)].map(([, word]) => word);
  return words.find((word) => !known.has(word) && !["true", "false", "null", "in"].includes(word)) || null;
}

/** A CSV's rows, header first, a text an export marked with a ' read without it; refused when too big or not a CSV. */
function parseCsv(csv) {
  const text = String(csv ?? "");
  if (Buffer.byteLength(text) > BULK_LIMITS.csvBytes) {
    throw new BulkError(`The file is bigger than ${BULK_LIMITS.csvBytes / 1024 / 1024} MB: split it.`, 413);
  }
  try {
    return parse(text, { bom: true, skip_empty_lines: true, relax_column_count: true }).map((row) => row.map(fromCsvCell));
  } catch (error) {
    throw new BulkError(`That isn't a CSV file this can read: ${error.message}`);
  }
}

/**
 * A CSV's rows before any is written, for a bot's change of many records, which asks first (appTools.js, D-311): each
 * row's cells by column name (lowercase), its id, and whether it puts its record away (an obsolete column of yes).
 * @param {string} csv
 */
export function csvRowsOf(csv) {
  const [header = [], ...rows] = parseCsv(csv);
  const names = header.map(cellName);
  return rows.map((line) => {
    const cells = Object.fromEntries(names.map((name, index) => [name, String(line[index] ?? "").trim()]));
    return { id: cells.id || "", obsolete: yesCell(cells.obsolete), cells };
  });
}

/**
 * What a bot's command reaches through its gateway at http://data.mercbot (D-183), one handler a command, counting the
 * rows it writes: GET /tables, GET /tables/<table>/export?where=, and POST /tables/<table>/import or /change with a CSV
 * body (?check=1 checks without writing, ?file= names it for the audit). Answers `{ status, json }`, or an export's CSV
 * as `{ status, text }`.
 * @param {ReturnType<typeof createBulkData>} bulk
 */
export function commandDataHandler(bulk) {
  let written = 0;
  return async function handle({ method, path: wanted, query = {}, body = "" }) {
    const [, root, encoded = "", action = "", extra] = String(wanted).split("/");
    const table = decodeURIComponent(encoded);
    try {
      if (root !== "tables" || extra !== undefined) throw new BulkError("mercbot-data knows /tables, /tables/TABLE/export, /import and /change.", 404);
      if (method === "GET" && !table) return { status: 200, json: await bulk.tables() };
      if (method === "GET" && action === "export") return { status: 200, text: (await bulk.exportCsv({ table, where: query.where || "" })).csv };
      if (method === "POST" && (action === "import" || action === "change")) {
        const operation = action === "import" ? bulk.importCsv : bulk.changeCsv;
        const dryRun = query.check === "1";
        const result = await operation({ table, csv: body, file: query.file || "mercbot-data", dryRun, maxRows: BULK_LIMITS.commandRows - written });
        written += (result.imported || 0) + (result.changed || 0) + (result.obsolete || 0);
        return { status: 200, json: result };
      }
      throw new BulkError(`mercbot-data can't ${method} ${wanted}.`, 404);
    } catch (error) {
      return { status: Number(error?.status) || 400, json: { error: error?.message || String(error) } };
    }
  };
}

/**
 * The home's tables as a bot reads them (data_tables, `mercbot-data tables`) and the bulk actions, for one bot's turn.
 * @param {object} dependencies
 * @param {import("@local/apps/server/types").Apps} dependencies.apps
 * @param {() => Promise<object>} dependencies.ctx the gate ctx the bot works in (botGateCtx), with its chat's readers
 * @param {import("./types.js").CallOptions} dependencies.call
 * @param {(table: object, change: { kind: "import" | "change", count: number, rows?: object[] }, write: () => Promise<object>) =>
 *   Promise<object>} [dependencies.writes] how a file's records are written (`write`): `count` of them added or changed,
 *   a change's `rows` given ({ id, obsolete, values }, its cells by field id). A command's are counted with the reply's
 *   other changes of the table, which may refuse them (appTools.js manyRecords, D-311); a check is never passed through it
 */
export function createBulkData({ apps, ctx, call, writes = (_table, _change, write) => write() }) {
  const { registry, gate } = apps;

  /**
   * The home's tables and how they're linked (D-130): what each links to, what links to it, and the one-to-one
   * extensions that hold more about its records; those closed to the person the bot works for, by name; and the shared
   * tables the home doesn't have yet, for table_ensure.
   */
  async function tables() {
    // Only the tables the person the bot works for may read (D-138), and in a chat everyone who can open it (D-112).
    const gateCtx = await ctx();
    const { chatReaders, ...asker } = gateCtx;
    const live = (await registry.loadTables(call)).filter((table) => !table.obsolete);
    const askerReads = await Promise.all(live.map((table) => gate.canReach(asker, table, "read")));
    const readable = chatReaders ? await Promise.all(live.map((table) => gate.canReach(gateCtx, table, "read"))) : askerReads;
    const tables = live.filter((_table, index) => readable[index]);
    const links = tables.flatMap((table) => table.fields
      .filter((field) => !field.obsolete && field.type === "link")
      .map((field) => ({
        from: table.key,
        to: tables.find((entry) => entry.id === field.options.target)?.key,
        unique: field.options.unique === true
      })));
    const keys = (list) => [...new Set(list)].filter(Boolean);
    // Every table the home has, closed ones too: a shared table closed to them is never one to add again.
    const have = new Set(live.map((table) => table.key));
    return {
      tables: tables.map((table) => ({
        table: table.key,
        label: table.label,
        // Each person's own (D-145): what a bot reaches there is the person it works for's records alone.
        ...(isPersonal(table) ? { personal: "each person's own: you see and change only the records of the person you work for, and what you add is theirs" } : {}),
        linksTo: keys(links.filter((link) => link.from === table.key && link.to !== table.key).map((link) => link.to)),
        linkedFrom: keys(links.filter((link) => link.to === table.key && link.from !== table.key && !link.unique).map((link) => link.from)),
        extendedBy: keys(links.filter((link) => link.to === table.key && link.unique).map((link) => link.from)),
        fields: table.fields
          .filter((field) => !field.obsolete)
          .map((field) => ({
            name: field.key,
            label: field.label,
            type: field.type,
            ...(field.options?.required ? { required: true } : {}),
            ...(field.options?.choices ? { choices: field.options.choices } : {}),
            ...(field.options?.target ? { linksTo: tables.find((entry) => entry.id === field.options.target)?.key } : {}),
            ...(isCalculated(field) ? calculatedInfo(table, field) : {}),
            ...(isRollup(field) ? { rollup: rollupByNames(tables, field) } : {})
          })),
        // Its checks across its fields (D-334), by names, which every save keeps to.
        ...(tableChecksByNames(table).length ? { checks: tableChecksByNames(table) } : {}),
        // Its ranges that may not overlap within a group (D-334), by names, which every save keeps to.
        ...(noOverlapByNames(table) ? { noOverlap: noOverlapByNames(table) } : {})
      })),
      // A table the person themselves may not open is named as closed to them, so the bot never offers to make it; one
      // only someone else in the chat may not open is left out, unnamed, as anything kept from them is (D-112).
      closed: live
        .filter((_table, index) => !askerReads[index])
        .map((table) => ({ table: table.key, label: table.label, note: closedNote(table) })),
      sharedTablesToAdd: apps.catalog.entries()
        .filter((entry) => !have.has(entry.key))
        .map((entry) => ({ table: entry.key, label: entry.label, about: entry.description, alsoCalled: entry.aliases }))
    };
  }
  /** A calculated field as data_tables lists it (D-78): its formula by names, and what is wrong with it, if anything. */
  function calculatedInfo(table, field) {
    const named = fieldByNames(table, field);
    // A field it used that was removed stays in it by id, and it shows "—" until its formula changes.
    const error = refersToRemovedField(named.options.formula)
      ? "it uses a field that was removed, so it shows \"—\": change its formula with field_formula."
      : checkCalculated(table, named).error;
    return { calculated: named.options.formula, ...(error ? { needsAttention: error } : {}) };
  }

  /** The table, by key, the bot may read here (D-112, D-138); refusals in the gate's own words. */
  const tableOf = async (name, context) => (await gate.tableAs(context, name)).table;

  /** The table, by key, which the person the bot works for may change (D-138), before anything of the file is read. */
  async function changeableTable(name, context) {
    const table = await tableOf(name, context);
    if (!(await gate.canReach(context, table, "change"))) {
      throw new BulkError(`The person you work for may read ${table.key} but not change it, so nothing was added or changed.`, 403);
    }
    return table;
  }

  /** A CSV's header and rows; refused when it has no rows, or more than `maxRows` (what a command may still write). */
  function sheetOf(csv, maxRows) {
    const [header = [], ...rows] = parseCsv(csv);
    if (!rows.length) throw new BulkError("The file has no rows under its header.");
    if (rows.length > maxRows) {
      throw new BulkError(`This command may write ${maxRows} more rows, and the file has ${rows.length}: run another command for the rest.`, 429);
    }
    return { header, rows };
  }

  /** A table's records, or those `where` picks, as a CSV: an id column, then each live field by its name. */
  async function exportCsv({ table: name, where = "" }) {
    const context = await ctx();
    const table = await tableOf(name, context);
    const compiled = where ? wherePlan(table, where) : { plan: null };
    if (compiled.error) throw new BulkError(compiled.error);
    const fields = table.fields.filter((field) => !field.obsolete);
    const rows = [["id", ...fields.map((field) => field.key)]];
    for (let number = 1; ; number += 1) {
      const page = await gate.read(context, table.id, { where: compiled.plan, page: { size: PAGE_MAX, number } });
      if (Math.max(page.total ?? 0, rows.length - 1 + page.records.length) > BULK_LIMITS.exportRows) {
        throw new BulkError(
          `${table.key} has more than ${BULK_LIMITS.exportRows} records${where ? " matching that filter" : ""}: ` +
          "export them a part at a time, with a filter."
        );
      }
      rows.push(...page.records.map((record) => [record.id, ...fields.map((field) => toCell(field, record[field.id], false))]));
      if (page.records.length < PAGE_MAX) break;
    }
    return { table: table.key, rows: rows.length - 1, csv: stringify(rows.map((row) => row.map(csvCell))) };
  }

  /**
   * A CSV's rows added as new records: columns matched to fields by name or label, the whole file in one call to the gate,
   * which checks every row and writes them all in one transaction or none (up to 10,000 rows, IMPORT_LIMITS).
   */
  async function importCsv({ table: name, csv, file = "", dryRun = false, maxRows = Infinity }) {
    const context = await ctx();
    const table = await changeableTable(name, context);
    const { header, rows } = sheetOf(csv, dryRun ? Infinity : maxRows);
    const { columns, ignored, calculated, missing } = matchColumns(table, header);
    if (!columns.some(Boolean)) throw new BulkError(`No column of the file is a field of ${table.key}: name them as data_tables lists them.`);
    if (missing.length) throw new BulkError(`The file has no column for ${missing.map((field) => field.key).join(", ")}, which every record needs.`);
    const importing = { ...context, via: { kind: "import", file: String(file).slice(0, 200) } };
    const records = rowsFromSheet(rows, columns);
    const write = () => gate.importRecords(importing, table.id, records, { dryRun, firstRow: 2 });
    const { imported, errors } = await (dryRun ? write() : writes(table, { kind: "import", count: records.length }, write));
    return { table: table.key, ...(dryRun && !errors.length ? { checked: records.length } : { imported }), errors, ignored, calculated };
  }

  /**
   * A CSV's records changed: its `id` column names each, its other columns hold the new values (an empty cell leaves
   * the field as it is), and an `obsolete` column of yes marks a record obsolete instead. The whole file in one call to
   * the gate, all or none (up to 10,000 rows, IMPORT_LIMITS).
   */
  async function changeCsv({ table: name, csv, file = "", dryRun = false, maxRows = Infinity }) {
    const context = await ctx();
    const table = await changeableTable(name, context);
    const { header, rows: lines } = sheetOf(csv, dryRun ? Infinity : maxRows);
    const idAt = header.findIndex((cell) => cellName(cell) === "id");
    if (idAt < 0) throw new BulkError("The file needs an id column naming the record each row changes, as an export has.");
    const obsoleteAt = header.findIndex((cell) => cellName(cell) === "obsolete");
    const { columns, ignored, calculated } = matchColumns(table, header.map((cell, index) => (index === idAt || index === obsoleteAt ? "" : cell)));
    const rows = lines.map((line) => ({
      id: String(line[idAt] ?? "").trim(),
      obsolete: obsoleteAt >= 0 && yesCell(line[obsoleteAt]),
      values: rowsFromSheet([line], columns)[0]
    }));
    const unnamed = rows.flatMap((row, index) => (row.id ? [] : [{ row: index + 2, message: "It has no id." }]));
    if (unnamed.length) return { table: table.key, changed: 0, obsolete: 0, errors: unnamed.slice(0, 20), ignored, calculated };
    const changing = { ...context, via: { kind: "import", file: String(file).slice(0, 200) } };
    const write = () => gate.changeRecords(changing, table.id, rows, { dryRun, firstRow: 2 });
    const { changed, obsolete, errors } = await (dryRun ? write() : writes(table, { kind: "change", count: rows.length, rows }, write));
    return {
      table: table.key,
      ...(dryRun && !errors.length ? { checked: rows.length } : { changed, obsolete }),
      errors,
      ignored,
      calculated
    };
  }

  return Object.freeze({
    tables,
    exportCsv,
    importCsv,
    changeCsv
  });
}
