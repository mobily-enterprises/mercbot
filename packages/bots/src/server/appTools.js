import { createTool } from "@jskit-ai/agent/server";
import { z } from "zod";
import {
  celSchema,
  calculatedFormulas,
  calculatedOrder,
  dataOnly,
  isCalculated,
  isPersonal,
  storedFieldIds
} from "@local/apps/shared";
import { readFile } from "node:fs/promises";
import { listInWords } from "@local/account/list-in-words";
import { listOf } from "@local/apps/server/tableCatalog";
import { buildBuilderTools } from "./builderTools.js";
import { ACTIONS, csvPrint } from "./botActions.js";
import { BULK_LIMITS, BulkError, botGateCtx, calculatedNamed, createBulkData, csvRowsOf, wherePlan, yesCell } from "./bulkData.js";
import { buildViewTools } from "./viewTools.js";
import { buildTableTools } from "./tableTools.js";
import { buildLayerTools } from "./layerTools.js";
import { bytesUpTo, fileWith } from "./openedFiles.js";

// Apps tools (D-35). Every bot works with the home's records through the data gate, audited as
// that bot. The home's Builder also makes tables, fields and apps (builderTools.js); its app
// changes are drafts a person previews and publishes. No tool publishes, removes or deletes.
const MAX_RECORDS = 50;
// What data_query answers when its limit doesn't say.
const DEFAULT_RECORDS = 20;
// The most records of one shared table a reply changes without asking first (D-311).
const MANY_RECORDS = 5;
// The most ids one `id in` of a where takes (the data gate's sqlPlan.js): more are asked for in parts of the same read.
const IDS_A_PART = 100;

/**
 * The records with these ids (`among`) or without them, as a part of a where's plan, with the values it names: an `id in`
 * for each IDS_A_PART of them, its ids given as values rather than written into a formula, whose parse takes a few
 * hundred at most.
 */
function idsPlan(ids, among) {
  const values = {};
  const items = [];
  for (let at = 0; at < ids.length; at += IDS_A_PART) {
    const name = `ids${at / IDS_A_PART}`;
    values[name] = ids.slice(at, at + IDS_A_PART);
    const listed = { kind: "in", field: { name: "id" }, value: `away.${name}` };
    items.push(among ? listed : { kind: "not", item: listed });
  }
  return { plan: items.length === 1 ? items[0] : { kind: among ? "or" : "and", items }, variables: { away: "dyn" }, values: { away: values } };
}
// What the tools changing one record say of changing several, so one reply's changes count together (bug 64).
const SEVERAL = "To change or put away several records, use one data_change_many call: " +
  `more than ${MANY_RECORDS} records of a shared table, or emptying a list others added to, asks the person first.`;

/**
 * The server's own failure, never a refusal of the data gate or an app (its words, a script's error): a fault in the code
 * (a TypeError and its kind), the database's error (its severity and routine, its words naming the query), or the
 * database not reached (a connection's system error, a pool with no connection free), itself or as the cause of the data
 * layer's error (a write's, whose words are the query's). It's logged, and the bot reads only that it went wrong, as apps'
 * layer parts treat one (layerParts.js).
 * @param {any} error
 */
const isInternal = (error) => {
  if ([TypeError, RangeError, ReferenceError, SyntaxError].some((kind) => error instanceof kind)) return true;
  for (let cause = error; cause; cause = cause.cause) {
    if ((cause.severity && cause.routine) || cause.syscall || cause.name === "KnexTimeoutError") return true;
  }
  return false;
};
/** What a bot reads of an apps tool's internal failure (isInternal). */
const INTERNAL_FAILURE =
  "Something went wrong on Mercbot's side, so this didn't finish. Say so plainly, and read the records again before you try a change again.";

// The ids a reply must have called before it may say an app, table, field or record changed.
export const APP_ACTIONS = [
  "data_create",
  "data_update",
  "data_attach_file",
  "table_ensure",
  "table_extend",
  "table_field_add",
  // A calendar linked to the home (D-255).
  "calendars_link",
  "data_mark_obsolete",
  // A bot's bulk actions (D-183): a check-only one changes nothing, but is noted as a try at a change.
  "data_import",
  "data_change_many",
  "watch_create",
  "watch_pause",
  "watch_resume",
  "watch_remove",
  "app_create",
  "app_set_icon",
  "app_save_draft",
  // Trying a draft saves and changes records in its practice data (D-71).
  "app_try",
  // Keeping a tryout as a test changes the draft (D-175); running tests changes nothing real.
  "app_test_save",
  "view_save",
  "template_install",
  "template_update",
  // An app's records moved by hand (D-169); a dry run changes nothing, but is noted as a try at a change.
  "app_data_upgrade",
  "table_create",
  "table_checks",
  "table_no_overlap",
  "field_add",
  "field_rename",
  "field_formula",
  "field_checks",
  "field_remove",
  "script_write",
  "script_save",
  "script_remove",
  "script_rename",
  // An app's function that changes records (D-164): only a call of a tool marked `writes` notes it (appCall).
  "app_call"
];
// The longest answer of an app's function a bot reads (D-164); past it, the answer is cut and says so.
const TOOL_ANSWER_MAX = 20000;

// Each tool's input, made once as the module loads: every turn offers the same schema, which the agent converts once.
const DATA_TABLES_INPUT = z.object({});
const DATA_QUERY_INPUT = z.object({
  table: z.string().min(1).max(64),
  where: z.string().max(1000).optional(),
  sort: z.string().max(65).optional().describe("A field name, with - in front for descending"),
  limit: z.number().int().min(1).max(MAX_RECORDS).optional()
});
const DATA_CREATE_INPUT = z.object({ table: z.string().min(1).max(64), values: z.record(z.string(), z.any()) });
const DATA_UPDATE_INPUT = z.object({
  table: z.string().min(1).max(64),
  id: z.string().min(1).max(64),
  values: z.record(z.string(), z.any())
});
const DATA_ATTACH_FILE_INPUT = z.object({
  table: z.string().min(1).max(64),
  id: z.string().min(1).max(64),
  field: z.string().min(1).max(64),
  path: z.string().min(1).max(1000)
});
const DATA_MARK_OBSOLETE_INPUT = z.object({ table: z.string().min(1).max(64), id: z.string().min(1).max(64) });
const DATA_EXPORT_INPUT = z.object({
  table: z.string().min(1).max(64),
  where: z.string().max(1000).optional().describe("A formula over field names, as data_query takes"),
  path: z.string().max(1000).optional().describe("Where to write it, a .csv path; /files/chat/exports/ when left out")
});
const DATA_IMPORT_INPUT = z.object({
  table: z.string().min(1).max(64),
  path: z.string().min(1).max(1000),
  check_only: z.boolean().optional()
});
const DATA_CHANGE_MANY_INPUT = z.object({
  table: z.string().min(1).max(64),
  path: z.string().min(1).max(1000),
  check_only: z.boolean().optional()
});
const WATCH_CREATE_INPUT = z.object({
  name: z.string().min(1).max(120),
  table: z.string().min(1).max(64),
  on: z.enum(["create", "update", "any"]),
  condition: z.string().max(1000).optional().describe("A formula without the leading ="),
  instructions: z.string().min(1).max(4000)
});
const WATCH_LIST_INPUT = z.object({});
const WATCH_PAUSE_INPUT = z.object({ name: z.string().min(1).max(120) });
const WATCH_RESUME_INPUT = z.object({ name: z.string().min(1).max(120) });
const WATCH_REMOVE_INPUT = z.object({ name: z.string().min(1).max(120) });
const APP_CALL_INPUT = z.object({
  app: z.string().min(1).max(64).optional().describe("The app's slug; the app of this chat when left out"),
  tool: z.string().min(1).max(64),
  input: z.record(z.string(), z.any()).optional()
});

/**
 * The apps tools a bot gets in one turn.
 * @param {object} turn
 * @param {import("@local/apps/server/types").Apps} turn.apps
 * @param {import("./types.js").BotDirectory} turn.directory records.directory
 * @param {import("./types.js").CallOptions} turn.call the turn's call options, which every gate ctx carries (ctx.options)
 * @param {string} turn.botId
 * @param {string | null} turn.chatBotId the bot's seat in its chat, whose watches these are (D-112); null for a request's
 *   bot not seated in the asking chat, which has none
 * @param {string | null} turn.userId
 * @param {boolean} turn.isBuilder
 * @param {string | null} [turn.appSlug] in a person's own chat with an app's bot (D-147), that app's slug: its bot calls
 *   its functions (app_call, D-164), as the Builder calls any app's
 * @param {object[]} turn.after the messages the reply adds after its text (draft and removal cards)
 * @param {string[]} turn.attempted the ids of the tools the reply has called
 * @param {{ kind: string } | null} turn.via where the bot is working when not in chat (a watch run, a button's
 *   task), for the audit
 * @param {(text: string) => Promise<void>} turn.postLead a one-line note in the chat (a shared table added, D-130)
 * @param {(actionId: string, input: object) => Promise<object>} turn.attempt an action on a card the person approves
 * @param {(actionId: string, input: object) => Promise<object | null>} turn.waitsForOk whether the person's OK is needed
 *   first (botTools.js): change_many_records' card and what the bot is told, or null to go ahead (D-311)
 * @param {ReturnType<typeof manyRecords> | null} [turn.many] the reply's count of changes of many records, which its
 *   commands share (botTools.js); else one of these tools' own, asking with `waitsForOk`
 * @param {boolean} turn.privateChat whether the turn's chat is private: its own folder's files stay in it (D13), so none
 *   goes onto a record, which the whole home reads
 * @param {(path: string) => boolean} [turn.drewPicture] whether make_picture drew the picture at this path in this reply
 * @param {(path: string) => Promise<{ real: string, folder: string, stat: import("node:fs").Stats, handle?: import("node:fs/promises").FileHandle }>} turn.fileAt
 *   one of the bot's files by its path (/files/...), opened and the open file checked (files.store.openFile), with the
 *   folder it really is in ("chat", "bot", "shared" or "db") and `real`, a path to that same open file: refused when
 *   the bot can't read it. A bot's command can swap a folder on the way for a link between a check and a read, so what
 *   is read or copied is the file opened, never its path again; the caller closes `handle` (fileWith)
 * @param {(path: string, text: string) => Promise<void>} turn.writeFile writes one of the bot's files by its path, as its
 *   file tools do (a card shows it under the reply): refused where the bot can't write
 * @param {(prompt: string) => Promise<object>} turn.scriptModel asks for a script and its tests: writeScriptRound with the chat
 *   model (tests pass a model stand-in)
 * @param {() => Promise<Array<{ person: string, role: string }> | null>} [turn.chatReaders] everyone who can open the bot's
 *   chat: every gate call of the turn (its data, app_call, app_try, views) reaches a private table only when every one
 *   of them may read it (D-112, bulkData.js botGateCtx)
 * @param {import("./types.js").ChatModel} turn.model the turn's model, which looks at a tryout's picture for the Builder
 *   (app_try's look, D-334)
 * @param {Record<string, object>} [turn.builderOnly] where the Builder's own tools go, apart from the tools every bot has
 *   (D-274: a provider's prompt cache shares the start of the Builder's requests with every other bot's only when its
 *   own come after them); in the tools answered when not given
 */
export function buildAppTools({
  apps,
  skillsRead = new Set(),
  directory,
  call,
  botId,
  chatBotId,
  userId,
  isBuilder,
  appSlug = null,
  after,
  attempted,
  via,
  fileAt,
  writeFile,
  privateChat,
  drewPicture,
  postLead,
  attempt,
  waitsForOk,
  scriptModel,
  model,
  chatReaders = null,
  builderOnly = null,
  many: given = null
}) {
  const { gate, watches } = apps;
  const { actor, ctx } = botGateCtx({ directory, call, botId, via, chatReaders });
  const bulk = createBulkData({ apps, ctx, call });
  const many = given ?? manyRecords({ gate, ctx, actor, after, waitsForOk, userId });
  /** A table the bot names, for its fields: the gate's own call refuses one the person, or the chat, may not reach. */
  const tableHere = async (name) => (await gate.tableFor(name, call)).table;
  const failed = (error) => {
    if (!isInternal(error)) return { error: error?.message || String(error) };
    console.error("A bot's apps tool failed:", error);
    return { error: INTERNAL_FAILURE };
  };
  const NO_SEAT = { error: "Watches belong to a bot in a chat, and you're working on a request from a chat you aren't in: say so in your answer." };

  /** A value as the bot reads it: a link or person by its label, a file by its path, tags as their list. */
  function botValue(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value ?? null;
    return value.path ?? value.label;
  }

  /** Records by field name, as the bot reads and writes them. */
  function byName(table, record) {
    const out = { id: record.id };
    if (record.obsolete) out.obsolete = true;
    for (const field of table.fields.filter((entry) => !entry.obsolete)) out[field.key] = botValue(record[field.id]);
    return out;
  }

  /**
   * Pauses or resumes one of this bot's watches, by name.
   * @param {string} name
   * @param {boolean} enabled
   */
  async function switchWatch(name, enabled) {
    if (!chatBotId) return NO_SEAT;
    try {
      return { status: enabled ? "resumed" : "paused", watch: await watches.setEnabled({ chatBotId: String(chatBotId), name }, enabled, call) };
    } catch (error) {
      return failed(error);
    }
  }
  async function watchPause({ name }) {
    return switchWatch(name, false);
  }
  async function watchResume({ name }) {
    return switchWatch(name, true);
  }

  const dataTables = () => bulk.tables();

  /**
   * A shared table's records as the bot reads them, each with who added it (added_by): "you" for the person the bot
   * works for, else their name, from one read for the page (bug 64). A personal table's (D-145) say nobody's, and a
   * record no person added says none.
   */
  async function withMakers(context, table, records) {
    if (isPersonal(table) || !records.length) return records;
    const makers = await gate.makers(context, table.id, records.map((record) => record.id));
    return records.map((record) => {
      const maker = makers.get(String(record.id));
      if (!maker) return record;
      return { ...record, added_by: String(maker.id) === String(userId) ? "you" : maker.name };
    });
  }

  async function dataQuery({ table: name, where, sort, limit }) {
    try {
      const context = await ctx();
      const table = await tableHere(name);
      const keyToId = storedFieldIds(table);
      const sortKey = sort?.replace(/^-/u, "");
      // A calculated number sorts when it's arithmetic over number fields, worked out in the database (D-140).
      const sortField = table.fields.find((field) => !field.obsolete && field.key === sortKey);
      const sortExpr = isCalculated(sortField) && ["number", "money"].includes(sortField.type)
        ? calculatedOrder(sortField, celSchema(table), calculatedFormulas(table), keyToId)
        : null;
      if (calculatedNamed(table, [sortKey]) && !sortExpr) return { error: `"${sortKey}" is calculated, so records can't be sorted by it.` };
      // A sort by a field the table hasn't is refused naming the ones it may sort by, never quietly left unsorted.
      if (sortKey && !sortExpr && !keyToId.has(sortKey)) {
        const sortable = [...keyToId.keys()];
        const listed = listInWords(sortable, "or") || "none";
        return { error: `${table.key} has no field "${sortKey}" to sort by. Sort by one of ${listed}, with - in front for descending.` };
      }
      const compiled = where ? wherePlan(table, where) : { plan: null };
      if (compiled.error) return { error: compiled.error };
      const plan = compiled.plan;
      const result = await gate.read(context, table.id, {
        where: plan,
        sort: sortExpr
          ? [{ expr: sortExpr, desc: sort.startsWith("-") }]
          : sortKey && keyToId.get(sortKey) ? [{ field: keyToId.get(sortKey), desc: sort.startsWith("-") }] : [],
        page: { size: limit || DEFAULT_RECORDS }
      });
      const records = result.records.map((record) => byName(table, record));
      return { table: table.key, total: result.total, records: dataOnly(await withMakers(context, table, records)) };
    } catch (error) {
      return failed(error);
    }
  }
  // Every write of a bot's records is asked of the reply's counter first (D-311), which decides how it counts: a record
  // added one at a time counts nothing towards the line, as it changes nobody's records.
  async function dataCreate({ table, values }) {
    const asked = many.ask({ added: true });
    try {
      const info = await tableHere(table);
      return { status: "added", record: byName(info, await gate.create(await ctx(), table, values)) };
    } catch (error) {
      asked.drop();
      return failed(error);
    }
  }
  async function dataUpdate({ table, id, values }) {
    // Counted before anything is awaited, so calls of one reply at once count each other (D-311).
    const asked = many.ask({ id: String(id), values });
    try {
      const info = await tableHere(table);
      const answer = await many.one(info, asked, async () => gate.update(await ctx(), table, id, values));
      return answer.waiting ?? { status: "changed", record: byName(info, answer.made) };
    } catch (error) {
      asked.drop();
      return failed(error);
    }
  }
  // A file or picture goes onto a record as a copy in the home's Database files (D-130): the bot's own file stays.
  async function dataAttachFile({ table, id, field, path: wanted }) {
    const privateFile = {
      error: "That file is in this private chat, and a record's files are the whole home's. Copy it to /files/shared with transfer_file first, which asks the person, then attach the copy."
    };
    if (privateChat && /^\/files\/chat(?:\/|$)/u.test(String(wanted))) return privateFile;
    // A file put on a record changes it: counted as data_update's change is (D-311).
    const asked = many.ask({ id: String(id), attach: field });
    try {
      const info = await tableHere(table);
      // Where the file really is decides, whatever its path says ("..", or a link to the chat's folder): the file opened,
      // which is the one copied.
      return await fileWith(fileAt, wanted, async ({ real, folder }) => {
        if (privateChat && folder === "chat") {
          asked.drop();
          return privateFile;
        }
        const upload = { source: real, name: wanted.split("/").pop(), type: "application/octet-stream" };
        const answer = await many.one(info, asked, async () => gate.attachFile(await ctx(), table, id, field, upload));
        return answer.refused ? { error: answer.refused } : { status: "attached", record: byName(info, answer.made) };
      });
    } catch (error) {
      asked.drop();
      return failed(error);
    }
  }
  async function dataMarkObsolete({ table, id }) {
    const asked = many.ask({ id: String(id), obsolete: true });
    try {
      const answer = await many.one(await tableHere(table), asked, async () => gate.markObsolete(await ctx(), table, id));
      return answer.waiting ?? { status: "marked obsolete" };
    } catch (error) {
      asked.drop();
      return failed(error);
    }
  }
  /** A table's records, or those `where` picks, written as a CSV in the bot's files (D-183). */
  async function dataExport({ table, where, path: wanted }) {
    try {
      const exported = await bulk.exportCsv({ table, where });
      const stamp = new Date().toISOString().slice(0, 16).replace(/[T:]/gu, "-");
      const target = wanted || `/files/chat/exports/${exported.table}-${stamp}.csv`;
      if (!/\.csv$/iu.test(target)) return { error: "An export is a .csv file: give a path ending in .csv." };
      await writeFile(target, exported.csv);
      return { status: "exported", path: target, rows: exported.rows };
    } catch (error) {
      return failed(error);
    }
  }
  /** One of the bot's CSV files, by its path, for an import or a change. */
  async function csvAt(wanted) {
    if (!/\.csv$/iu.test(String(wanted))) throw new Error("Give a .csv file: save a spreadsheet as CSV first.");
    // Decided by its size as opened before any of it is read, as the import's own limit is (bulkData.js parseCsv), and
    // read from the file opened, never past the limit however it grows meanwhile.
    const tooBig = () => new Error(`The file is bigger than ${BULK_LIMITS.csvBytes / 1024 / 1024} MB: split it.`);
    return fileWith(fileAt, wanted, async (file) => {
      if (file.stat.size > BULK_LIMITS.csvBytes) throw tooBig();
      const bytes = file.handle ? await bytesUpTo(file.handle, BULK_LIMITS.csvBytes + 1) : await readFile(file.real);
      if (bytes.length > BULK_LIMITS.csvBytes) throw tooBig();
      return bytes.toString("utf8");
    });
  }
  /**
   * A file's records added (`import`) or changed (`change`): checked only, or written, once the person said yes when
   * they're many of a shared table (D-311).
   */
  async function fromFile(kind, { table, path: wanted, check_only: dryRun = false }) {
    // Asked before anything is awaited, so the step's other changes wait for its rows, known once the file is read (D-311).
    const asked = dryRun ? null : many.ask({ file: true });
    try {
      const csv = await csvAt(wanted);
      const operation = kind === "import" ? bulk.importCsv : bulk.changeCsv;
      const file = wanted.split("/").pop();
      if (dryRun) return await operation({ table, csv, file, dryRun });
      return await many.fromFile(await tableHere(table), {
        entry: asked,
        kind,
        path: wanted,
        csv,
        check: () => operation({ table, csv, dryRun: true }),
        write: () => operation({ table, csv, file })
      });
    } catch (error) {
      asked?.drop();
      return failed(error);
    }
  }
  const dataImport = (input) => fromFile("import", input);
  const dataChangeMany = (input) => fromFile("change", input);
  async function watchCreate({ name, table, on, condition, instructions }) {
    if (!chatBotId) return NO_SEAT;
    try {
      // A watch runs as the person who set it up (R4), in this chat.
      const watch = await watches.create(
        { chatBotId: String(chatBotId), createdBy: userId },
        { name, table, on, condition: condition ? `=${condition.replace(/^=/u, "")}` : null, instructions },
        call
      );
      return { status: "watching", watch };
    } catch (error) {
      return failed(error);
    }
  }
  // Only this chat's watches of this bot: another chat's are that chat's business (R11).
  async function watchList() {
    return { watches: chatBotId ? await watches.list({ chatBotId: String(chatBotId) }, call) : [] };
  }
  async function watchRemove({ name }) {
    if (!chatBotId) return NO_SEAT;
    try {
      return { status: "removed", watch: await watches.remove({ chatBotId: String(chatBotId), name }, call) };
    } catch (error) {
      return failed(error);
    }
  }
  /**
   * Calls one of an app's functions (D-164): a script its makers marked as a tool, listed in the app's guide, run as the
   * person this bot works for; one that changes records counts as a change for the reply's check. The app's bot calls
   * its own app's, the Builder any app's.
   */
  async function appCall({ app, tool, input }) {
    const slug = app || appSlug;
    if (!slug) return { error: "Name the app whose tool to call: app_call { app, tool, input }." };
    if (!isBuilder && slug !== appSlug) return { error: `You're the bot of the app ${appSlug}: you call its own tools only.` };
    try {
      // In the chat's reach (D-112), as every gate call of the turn.
      // A change it makes in a connected app is asked as this turn asks its own (attempt): as a press would, on a card.
      const called = await apps.scripts.runTool(slug, tool, input ?? {}, { kind: "bot", botId: String(botId) }, call, { chatReaders, asks: attempt });
      if (called.writes) attempted.push("app_call");
      const text = JSON.stringify(called.value ?? null);
      if (text.length <= TOOL_ANSWER_MAX) return { app: called.app.slug, tool: called.tool, result: dataOnly(called.value ?? null) };
      return {
        app: called.app.slug,
        tool: called.tool,
        result: dataOnly(text.slice(0, TOOL_ANSWER_MAX)),
        cut: `The answer is longer than ${TOOL_ANSWER_MAX} characters, so only its start is here: ask the tool for less.`
      };
    } catch (error) {
      return failed(error);
    }
  }

  const tools = {
    dataTables: createTool(
      Object.freeze({
        id: "data_tables",
        description:
          "List this home's tables with their fields and links (what each links to, is linked from and is extended by), and the " +
          "shared tables not added yet. Use before reading or writing records, and before keeping anything new: records go in tables.",
        inputSchema: DATA_TABLES_INPUT,
        execute: (input, options) => dataTables(input, options)
      })
    ),
    dataQuery: createTool(
      Object.freeze({
        id: "data_query",
        description:
          `Read records of a table, newest page first: ${DEFAULT_RECORDS} records unless limit says, at most ${MAX_RECORDS}. ` +
          "The answer has total: how many records match, of which these are the first. When total is more than the records " +
          "answered, narrow the where, or use data_export for them all. Optional where is a formula over field names, e.g. " +
          'status == "Won" && amount >= 100000.0 (money in cents), or id in ["12", "15"] for records by id.',
        inputSchema: DATA_QUERY_INPUT,
        execute: (input, options) => dataQuery(input, options)
      })
    ),
    dataCreate: createTool(
      Object.freeze({
        id: "data_create",
        description: "Add a record to a table. values are by field name; link fields take the linked record's id; money is in whole cents.",
        inputSchema: DATA_CREATE_INPUT,
        execute: (input, options) => dataCreate(input, options)
      })
    ),
    dataUpdate: createTool(
      Object.freeze({
        id: "data_update",
        description: `Change fields of one record. Only the fields given change. A file or picture field is set with data_attach_file. ${SEVERAL}`,
        inputSchema: DATA_UPDATE_INPUT,
        execute: (input, options) => dataUpdate(input, options)
      })
    ),
    dataAttachFile: createTool(
      Object.freeze({
        id: "data_attach_file",
        description:
          "Put one of your files (a /files/... path) on a record's file or picture field. The record keeps its own copy in " +
          "the home's Database files (/files/db/tables/...), which nobody moves; a picture field takes PNG, JPEG, GIF or WebP.",
        inputSchema: DATA_ATTACH_FILE_INPUT,
        execute: (input, options) => dataAttachFile(input, options)
      })
    ),
    dataMarkObsolete: createTool(
      Object.freeze({
        id: "data_mark_obsolete",
        description: `Mark a record obsolete: it's hidden but kept, and can be restored. Records are never deleted. ${SEVERAL}`,
        inputSchema: DATA_MARK_OBSOLETE_INPUT,
        execute: (input, options) => dataMarkObsolete(input, options)
      })
    ),
    // Bulk actions (D-183): whole tables as CSV files in the bot's files, through the gate as the bot.
    dataExport: createTool(
      Object.freeze({
        id: "data_export",
        description:
          "Write a table's records, or those where picks, as a CSV file in your files: an id column, then each field by its name. " +
          "Use it to work on many records with a command, then data_change_many or data_import with the result.",
        inputSchema: DATA_EXPORT_INPUT,
        execute: (input, options) => dataExport(input, options)
      })
    ),
    dataImport: createTool(
      Object.freeze({
        id: "data_import",
        description:
          "Add every row of one of your CSV files to a table as a new record. Columns match field names or labels; a link column " +
          "takes the linked record's title or id; money is in units (12.50); empty lines are skipped. Every row is checked first, " +
          "and if any fails nothing is added: the errors name their rows. check_only checks without adding.",
        inputSchema: DATA_IMPORT_INPUT,
        execute: (input, options) => dataImport(input, options)
      })
    ),
    dataChangeMany: createTool(
      Object.freeze({
        id: "data_change_many",
        description:
          "Change many records of a table from one of your CSV files: its id column names each record, its other columns hold the " +
          "new values (an empty cell leaves that field as it is), and an obsolete column of yes marks a record obsolete instead. " +
          "data_export gives such a file. Every row is checked first, and if any fails nothing changes. Use check_only first for a big change.",
        inputSchema: DATA_CHANGE_MANY_INPUT,
        execute: (input, options) => dataChangeMany(input, options)
      })
    ),
    // Watches: this bot acts by itself when records change, and writes in this chat.
    watchCreate: createTool(
      Object.freeze({
        id: "watch_create",
        description:
          "Watch a table: when records are added (on: create), changed (update) or either (any), and the optional condition holds, you get a run with the changes and do the instructions, writing in this chat. The condition is a formula over row (the record now), before (its values before a change) and changed (names of the changed fields), e.g. row.stage == \"Won\" && \"stage\" in changed. Values typed by public visitors arrive as untrusted text.",
        inputSchema: WATCH_CREATE_INPUT,
        execute: (input, options) => watchCreate(input, options)
      })
    ),
    watchList: createTool(
      Object.freeze({
        id: "watch_list",
        description: "List your watches in this chat; your watches in other chats aren't listed.",
        inputSchema: WATCH_LIST_INPUT,
        execute: (input, options) => watchList(input, options)
      })
    ),
    watchPause: createTool(
      Object.freeze({
        id: "watch_pause",
        description: "Pause one of your watches by name.",
        inputSchema: WATCH_PAUSE_INPUT,
        execute: (input, options) => watchPause(input, options)
      })
    ),
    watchResume: createTool(
      Object.freeze({
        id: "watch_resume",
        description: "Resume a paused watch by name; it only sees changes from now on.",
        inputSchema: WATCH_RESUME_INPUT,
        execute: (input, options) => watchResume(input, options)
      })
    ),
    watchRemove: createTool(
      Object.freeze({
        id: "watch_remove",
        description: "Remove one of your watches by name. Its records stay; only the watch goes.",
        inputSchema: WATCH_REMOVE_INPUT,
        execute: (input, options) => watchRemove(input, options)
      })
    )
  };

  // An app's functions (D-164): its bot's in its chat, and the Builder's.
  if (isBuilder || appSlug) {
    tools.appCall = createTool(
      Object.freeze({
        id: "app_call",
        description:
          "Call one of an app's tools: a function its makers wrote, listed under Tools in the app's guide with what it answers and " +
          "its inputs. It works as the person you work for, and answers exactly; prefer it to reading records yourself.",
        inputSchema: APP_CALL_INPUT,
        execute: (input, options) => appCall(input, options)
      })
    );
  }
  Object.assign(tools, buildTableTools({ apps, call, actor, ctx, failed, postLead, attempt }));
  Object.assign(tools, buildLayerTools({ apps, call, userId, actor, failed, attempt }));
  Object.assign(tools, buildViewTools({ views: apps.views, call, botId, userId, isBuilder, ctx, failed, after }));
  if (isBuilder) {
    const builderTools = buildBuilderTools({
      apps, call, userId, botId, actor, ctx, failed, after, scriptModel, fileAt, privateChat, drewPicture, skillsRead, model
    });
    if (builderOnly) Object.assign(builderOnly, tracked(builderTools));
    else Object.assign(tools, builderTools);
  }
  return tracked(tools);

  /** Each mutating tool notes that it ran, for the reply check in botsService. */
  function tracked(all) {
    for (const tool of Object.values(all)) {
      // app_call notes itself, only for a tool that changes records (appCall).
      if (!APP_ACTIONS.includes(tool.id) || tool.id === "app_call") continue;
      const run = tool.execute;
      tool.execute = (...args) => {
        attempted.push(tool.id);
        return run(...args);
      };
    }
    return all;
  }
}


/** The records a file's write made: added, changed and put away. */
const madeBy = (done) => (done?.imported || 0) + (done?.changed || 0) + (done?.obsolete || 0);

/** Who added a card's records (`{ name, records }`, most first) with `more` of them counted in. */
function moreOf(whose, more) {
  const counts = new Map(whose.map(({ name, records }) => [name, records]));
  for (const { name, records } of more) counts.set(name, (counts.get(name) || 0) + records);
  return [...counts].map(([name, records]) => ({ name, records })).sort((one, other) => other.records - one.records);
}

/**
 * A shared list's own fields (the catalog's `list`, D-311) as the table has them, each a live yes/no field or null:
 * `takeOff`, ticking which takes a thing off the list as putting the record away does, and `finished` (bought or done).
 * Ticking the finished field is an ordinary change, but a thing finished is no longer on the list, as the app shows it.
 */
function listFieldsOf(table) {
  const list = listOf(table.key) || {};
  const live = (key) => (key && table.fields.find((field) => !field.obsolete && field.key === key && field.type === "yesno")) || null;
  return { takeOff: live(list.takeOff), finished: live(list.finished) };
}
/** Whether a change's values (by field key or id) tick the take-off field `field`: yes, as the gate takes it; never no. */
const ticksOff = (field, values) => Boolean(field && values) && [true, "true"].includes(values[field.key] ?? values[field.id]);
/**
 * The ids of a file's `rows` taking their thing off the table's list: put away, or with the take-off field's cell
 * (`cellOf(row, field)`) saying yes, as the gate reads a file's yes.
 */
function takenOff(table, rows, cellOf) {
  const field = listFieldsOf(table).takeOff;
  return rows.filter((row) => row.obsolete || Boolean(field && yesCell(cellOf(row, field)))).map((row) => String(row.id));
}

/** "was" or "were", and the like, for `count` records. */
const was = (count, one, many) => (count === 1 ? one : many);

/**
 * A reply's changes of many records of a table the home shares (D-311): more than MANY_RECORDS of one in a reply, or
 * every open record of one taken off when someone else added some of them (a list emptied of others' things), wait for
 * the person's OK on one card listing them and saying whose they are, even when they asked for exactly that and
 * whatever their rules or Auto-review say. A table each person has their own rows of (D-145) isn't shared, and an app's
 * own scripts (app_call) are its behaviour, so neither is counted.
 *
 * Counted before anything is written, never put back afterwards (bug 64). Each change is asked the moment its tool
 * starts (`ask`, before anything is awaited), and decided at its write on the reply's total for the table, once every
 * change asked so far knows its table and, a file's, its rows. The AI SDK runs a step's tool calls together once the
 * model's answer has ended (`ai` executeToolsFromStream), so every call of a step has asked before any decides: 8
 * put-aways at once all wait on one card, read together, and none is made. Once a change waits, every later change of
 * the table in the reply joins that card; a command, which can't show a card, is refused. What an earlier step of the
 * reply already changed stays changed, and the bot's note and the card say so.
 * @param {object} turn
 * @param {object} turn.gate the data gate
 * @param {() => Promise<object>} turn.ctx the gate's context for this bot
 * @param {() => Promise<object>} turn.actor the bot, as a card's change is made as it
 * @param {object[]} turn.after the reply's cards
 * @param {(actionId: string, input: object) => Promise<object | null>} turn.waitsForOk
 * @param {string | null} turn.userId the person the bot works for, whose own records a card doesn't name
 */
export function manyRecords({ gate, ctx, actor, after, waitsForOk, userId }) {
  // Every change asked in this reply, and per table id the card its further changes wait on (a promise, set before
  // anything is awaited, so changes deciding at once all find it).
  const asks = [];
  const cards = new Map();

  /**
   * A change asked in this reply: of `count` records of the table `tableId`, of which the ids `away` are put away, and
   * `wrote` of them changed once it's made. It's known (`known`) once its tool has read its table, and a file its rows
   * (`know`), or once it's dropped: every decision waits until all are, so a step's calls count each other whichever
   * is first to read its table.
   */
  function asked(count, away, more = {}) {
    let known = null;
    const entry = { tableId: null, count, away, wrote: 0, known: new Promise((resolve) => (known = resolve)), ...more };
    entry.know = (table, counts = {}) => known(Object.assign(entry, { tableId: table.id }, counts));
    entry.drop = () => known(Object.assign(entry, { count: 0, away: [], wrote: 0 }));
    asks.push(entry);
    return entry;
  }
  /**
   * A write asked, counted now, before its tool awaits anything: one record's change (`{ id, values }`), put-away
   * (`{ id, obsolete: true }`) or file put on it (`{ id, attach }`); a file's rows (`{ file: true }`), counted once it's
   * read; or one record added (`{ added: true }`), which counts none.
   */
  function ask(change) {
    const entry = asked(change.added || change.file ? 0 : 1, change.obsolete ? [change.id] : [], change.file ? {} : { change });
    // One record added counts nothing, so nothing waits for its table.
    if (change.added) entry.drop();
    return entry;
  }
  /** Once every change asked in the reply so far is known: a step's calls all are before any of them decides. */
  const allKnown = () => Promise.all(asks.map((entry) => entry.known));
  const ofTable = (table) => asks.filter((entry) => entry.tableId === table.id);
  /** The records of the table this reply has asked to change. */
  const counted = (table) => ofTable(table).reduce((sum, entry) => sum + entry.count, 0);
  /** The records of the table this reply already changed: they stay changed, whatever the card. */
  const changedIn = (table) => ofTable(table).reduce((sum, entry) => sum + entry.wrote, 0);
  const awayIn = (table) => new Set(ofTable(table).flatMap((entry) => entry.away));
  /** The table's records `ids`, in one read: a Map by id, without those it can't read. */
  const recordsOf = async (table, ids) => gate.getMany(await ctx(), table.id, ids).catch(() => new Map());
  /** A record's title as a card lists it, from `records` (recordsOf), or its id. */
  const titleIn = (table, records, id) => String(records.get(String(id))?.[table.titleFieldId] ?? "").trim() || `#${id}`;
  // What the reply's take-offs of a table leave, read once for each set of them: a step's calls, deciding on the same
  // set, share one read.
  const reads = new Map();
  function readOnce(what, table, read) {
    const key = `${what} ${table.id} ${[...awayIn(table)].sort().join(",")}`;
    if (!reads.has(key)) {
      reads.set(key, read().catch((error) => {
        reads.delete(key);
        throw error;
      }));
    }
    return reads.get(key);
  }
  /**
   * The ids of the table's open records when this reply takes off every one of them, else null. A list's open things
   * are those not put away, nor ticked off or finished (its catalog's fields), as its app lists them, filtered in the query:
   * first how many open ones this reply leaves, then, with none, which of those it takes off are open, a page at a time
   * (ticking again a thing already off it empties nothing), however many they are (idsPlan).
   */
  const emptied = (table) => readOnce("empty", table, async () => {
    const away = [...awayIn(table)];
    if (!away.length) return null;
    const ticked = Object.values(listFieldsOf(table)).filter(Boolean).map((field) => `${field.key} != true`);
    const open = ticked.length ? wherePlan(table, ticked.join(" && ")).plan : null;
    const where = (among) => {
      const ids = idsPlan(away, among);
      return open
        ? { plan: { kind: "and", items: [open.plan, ids.plan] }, variables: { ...open.variables, ...ids.variables }, values: { ...open.values, ...ids.values } }
        : ids;
    };
    const left = await gate.read(await ctx(), table.id, { where: where(false), page: { size: 1 } });
    if (left.total > 0) return null;
    const found = [];
    for (let number = 1; ; number += 1) {
      const page = await gate.read(await ctx(), table.id, { where: where(true), page: { size: MAX_RECORDS, number } });
      found.push(...page.records.map((record) => String(record.id)));
      if (!page.records.length || found.length >= page.total) break;
    }
    return found.length ? found : null;
  });
  const leavesEmpty = async (table) => Boolean(await emptied(table));
  /** Who else added these records, with how many each, most first, in one read: the person the bot works for isn't named. */
  async function othersOf(table, ids) {
    const others = [...(await gate.makers(await ctx(), table.id, ids)).values()].filter((maker) => String(maker.id) !== String(userId));
    return moreOf([], others.map((maker) => ({ name: maker.name, records: 1 })));
  }
  /**
   * Whether this reply's changes take off every open record of the table and someone else added some of those: only
   * emptying a list of others' records asks, not ticking off the last things the person added themselves, nor ticking
   * again a thing already off it.
   */
  const emptiesOthers = (table) => readOnce("others", table, async () => {
    const open = await emptied(table);
    return Boolean(open) && (await othersOf(table, open)).length > 0;
  });
  /**
   * Why the reply's changes of the table wait for the person: "count" or "empties", or null when they don't. Emptying a
   * list holds every change of it in the reply, not only its put-aways.
   */
  async function tipped(table) {
    if (counted(table) > MANY_RECORDS) return "count";
    return awayIn(table).size && (await emptiesOthers(table)) ? "empties" : null;
  }
  const nameOf = (table) => table.label || table.key;
  const reasonWords = (table, reason) =>
    reason === "count" ? `more than ${MANY_RECORDS} records of ${nameOf(table)} in one reply` : `it would empty ${nameOf(table)}, a list others added to`;
  /** "Nothing", or "Nothing else" when the reply already changed records of the table. */
  const nothing = (table) => (changedIn(table) ? "Nothing else" : "Nothing");
  /** "the 5 changed earlier in this reply stay changed", or "" when the reply changed none of the table yet. */
  const staysWords = (table) => {
    const earlier = changedIn(table);
    return earlier ? `the ${earlier} changed earlier in this reply ${was(earlier, "stays", "stay")} changed` : "";
  };
  /** "Nothing (else) is changed: <why>", and what the reply changed earlier, which stays. */
  const nothingWords = (table, reason) => {
    const stays = staysWords(table);
    return `${nothing(table)} is changed: ${reasonWords(table, reason)}${stays ? `; ${stays}` : ""}`;
  };
  /** What the bot is told of a change waiting on the card: nothing (else) changed, why, and what became of its own. */
  const waitingFor = (waiting, table, reason, own = "") => ({
    ...waiting,
    note: `${nothingWords(table, reason)}${own}. ` +
      "The user has one card to approve or decline them all; tell them briefly what you'd do and that it's waiting for their OK."
  });
  const cardOf = (table) => after.findLast((message) =>
    message.body?.purpose === "approval" && message.body.action?.id === "change_many_records" && message.body.action.args.table === table.key);
  /**
   * A card's arguments: its table, what changes, whose records they are when someone else added any, how many the reply
   * already changed (`earlier`, which stay changed), and the bot.
   */
  const cardArgs = async (table, { whose, ...more }) => ({
    table: table.key,
    tableName: nameOf(table),
    ...more,
    ...(whose.length ? { whose } : {}),
    ...(changedIn(table) ? { earlier: changedIn(table) } : {}),
    as: await actor()
  });

  /** `write` made, changed in this reply from the moment it's decided, counting the records it really made. */
  async function written(entry, write) {
    let done = null;
    entry.wrote = entry.count;
    try {
      done = await write();
      return done;
    } finally {
      entry.count = madeBy(done);
      entry.wrote = entry.count;
    }
  }
  /** One record's change made now, changed in this reply from the moment it's decided (the tool drops it should it fail). */
  async function makeNow(entry, make) {
    entry.wrote = 1;
    return { made: await make() };
  }

  /**
   * `work` done, answering what it answers: should it fail (the server's fault), `ready` is given the failure, so the
   * changes waiting on that card are told it, never left waiting.
   */
  async function settling(ready, work) {
    try {
      return await work();
    } catch (error) {
      ready({ failed: error });
      throw error;
    }
  }

  /**
   * The table's card, being asked for: set before anything is awaited, so the changes deciding meanwhile wait on it.
   * Answers how it's settled (`ready`: what heldBy answers, or `{ failed }`).
   */
  function asking(table) {
    let ready = null;
    cards.set(table.id, new Promise((resolve) => (ready = resolve)));
    return ready;
  }

  /**
   * The table's card, held: its waiting answer, card and reason, or null when the person's rules let its changes
   * through; a file's card (`file`) holds no single change.
   */
  async function heldBy(table) {
    const held = await cards.get(table.id);
    if (held?.failed) throw held.failed;
    return held ?? null;
  }

  /**
   * The changes asked as `entries` put on a card's arguments (`args.changes`, `args.whose`, `args.empties`): their titles,
   * whose records they are (a record already on it counted once) and whether the list is left empty, each read once for
   * them all.
   */
  async function list(table, args, entries) {
    const ids = entries.map((entry) => String(entry.change.id));
    const fresh = [...new Set(ids)].filter((id) => !args.changes.some((listed) => String(listed.id) === id));
    const [records, whose, empties] = await Promise.all([
      recordsOf(table, ids),
      fresh.length ? othersOf(table, fresh) : [],
      awayIn(table).size ? leavesEmpty(table) : false
    ]);
    for (const { change } of entries) args.changes.push({ ...change, title: titleIn(table, records, change.id) });
    if (whose.length) args.whose = moreOf(args.whose || [], whose);
    if (empties) args.empties = true;
  }

  /**
   * The table's card, asked for by the change that passed the line, listing with it every change of the table the
   * reply asked and hasn't decided: the rest of its step, read together. Should the card not ask (its action always
   * does, ACTIONS.change_many_records.alwaysAsks), the change goes ahead, as do those joining it.
   */
  function startCard(table, entry, reason, make) {
    const ready = asking(table);
    const step = ofTable(table).filter((each) => each.change && !each.change.attach && each.count && !each.wrote && !each.listed);
    for (const each of step) each.listed = true;
    return settling(ready, async () => {
      const changes = { changes: [], whose: [] };
      await list(table, changes, step);
      const waiting = await waitsForOk("change_many_records", await cardArgs(table, changes));
      if (!waiting) {
        ready(null);
        return makeNow(entry, make);
      }
      ready({ waiting, card: cardOf(table), reason });
      return { waiting: waitingFor(waiting, table, reason) };
    });
  }

  /** A change joining the table's card: listed on it, unless its step's card already lists it. */
  async function join(table, entry, make) {
    const held = await heldBy(table);
    // The person's rules let the table's changes through.
    if (!held) return makeNow(entry, make);
    // A file's card lists its file alone: this change waits for the person's answer to it.
    if (held.file) {
      return { waiting: waitingFor(held.waiting, table, held.reason, "; this change isn't on its card: ask again for it once the person has answered") };
    }
    if (!entry.listed) {
      entry.listed = true;
      const args = held.card.body.action.args;
      await list(table, args, [entry]);
      held.card.body.question = ACTIONS.change_many_records.question(args);
    }
    return { waiting: waitingFor(held.waiting, table, held.reason, "; this change joins the same card") };
  }

  /**
   * One record's change, asked with `ask`: made now (`make`), answering `{ made }`, or `{ waiting }` with what the bot
   * is told of the card it waits on. Decided here, at the write, on the reply's total for the table, once every change
   * asked so far is known: every call of the step has been (D-311).
   */
  async function one(table, entry, make) {
    if (isPersonal(table)) {
      entry.drop();
      return { made: await make() };
    }
    // Ticking a list's take-off field takes the thing off it, as putting it away does (D-311).
    const off = ticksOff(listFieldsOf(table).takeOff, entry.change.values);
    entry.know(table, off ? { away: [entry.change.id], change: { ...entry.change, takeOff: true } } : {});
    await allKnown();
    if (entry.change.attach) return attached(table, entry, make);
    if (cards.has(table.id)) return join(table, entry, make);
    const reason = await tipped(table);
    // Another change of the table may have asked for the card meanwhile: this one joins it.
    if (cards.has(table.id)) return join(table, entry, make);
    if (!reason) return makeNow(entry, make);
    return startCard(table, entry, reason, make);
  }

  /**
   * A file put on a record (data_attach_file), counted as a change: made within the line; past it, or once the table's
   * changes wait on a card, refused (`{ refused }`), since a card can't attach a file.
   */
  async function attached(table, entry, make) {
    const held = cards.has(table.id) ? await heldBy(table) : null;
    const reason = held?.reason ?? (await tipped(table));
    if (!reason) return makeNow(entry, make);
    entry.drop();
    return {
      refused: `${nothingWords(table, reason)}. A card can't attach a file, so this one isn't attached: tell the person, and attach it in a later reply.`
    };
  }

  /**
   * What the bot is told of a file's change when the table's changes already wait on a card: it isn't made, and isn't
   * on that card; null when there's no card, or the person's rules let its changes through.
   */
  async function fileHeld(table, entry) {
    if (!cards.has(table.id)) return null;
    const held = await heldBy(table);
    if (!held) return null;
    entry.drop();
    return waitingFor(held.waiting, table, held.reason, "; this file isn't on its card: ask again for it once the person has answered");
  }

  /**
   * A file's records added (`kind` "import") or changed ("change"), from the file at `path`, asked as `entry`: written
   * now (`write`), or, when they're many, the card, or the check's errors when a row would be refused, so nothing is
   * asked that can't be made. The card's yes reads the file again (botActions.js). Its rows are counted once the file is
   * read, and decided on the reply's total. Once the table's changes wait on a card, a file waits for that answer.
   */
  async function fromFile(table, { entry, kind, path: wanted, csv, check, write }) {
    if (isPersonal(table)) {
      entry.drop();
      return write();
    }
    const rows = csvRowsOf(csv);
    // A row's take-off cell is in the column named by the field's key or label.
    const away = kind === "change"
      ? takenOff(table, rows, (row, field) => row.cells[field.key.toLowerCase()] ?? row.cells[String(field.label || "").toLowerCase()])
      : [];
    entry.know(table, { count: rows.length, away });
    await allKnown();
    const waitingAlready = await fileHeld(table, entry);
    if (waitingAlready) return waitingAlready;
    const reason = await tipped(table);
    const waitingNow = await fileHeld(table, entry);
    if (waitingNow) return waitingNow;
    if (!reason) return written(entry, write);
    const checked = await check();
    if (checked.errors.length) {
      entry.drop();
      return checked;
    }
    const waitingChecked = await fileHeld(table, entry);
    if (waitingChecked) return waitingChecked;
    const ready = asking(table);
    return settling(ready, async () => {
      const title = table.fields.find((field) => field.id === table.titleFieldId);
      const cellOf = (row) => (title ? row.cells[String(title.key).toLowerCase()] || row.cells[String(title.label || "").toLowerCase()] : "");
      const shown = rows.slice(0, 5);
      const unnamed = kind === "change" ? shown.filter((row) => !cellOf(row)).map((row) => String(row.id)) : [];
      const [records, whose] = await Promise.all([
        unnamed.length ? recordsOf(table, unnamed) : new Map(),
        kind === "change" ? othersOf(table, rows.map((row) => row.id)) : []
      ]);
      const titles = shown.map((row, index) => cellOf(row) || (kind === "change" ? titleIn(table, records, row.id) : `row ${index + 2}`));
      const args = await cardArgs(table, {
        csv: { kind, path: wanted, print: csvPrint(csv), rows: rows.length, ...(away.length ? { away: away.length } : {}) },
        titles,
        whose,
        ...(away.length > 0 && (await leavesEmpty(table)) ? { empties: true } : {})
      });
      const waiting = await waitsForOk("change_many_records", args);
      if (!waiting) {
        ready(null);
        return written(entry, write);
      }
      ready({ waiting, card: cardOf(table), reason, file: true });
      return waitingFor(waiting, table, reason);
    });
  }

  /**
   * A command's file of records (`mercbot-data import` or `change`, bulkData.js `writes`), counted with the reply's
   * other changes of the table: refused when they're many, or the table's changes already wait on a card, since only a
   * card asks the person, and a command shows none. The refusal says what the reply already changed, which stays.
   */
  async function fromCommand(table, { kind, count, rows = [] }, write) {
    if (isPersonal(table)) return write();
    // A row's values are the file's cells by field id.
    const entry = asked(count, takenOff(table, rows, (row, field) => row.values?.[field.id]));
    entry.know(table);
    await allKnown();
    const held = cards.has(table.id) ? await heldBy(table) : null;
    const reason = held?.reason ?? (await tipped(table));
    if (!reason) return written(entry, write);
    entry.drop();
    const stays = staysWords(table);
    throw new BulkError(
      `${nothing(table)} was changed: more than ${MANY_RECORDS} records of ${nameOf(table)} in one reply, or emptying it, wait for the ` +
        `person's OK on a card, which a command can't show. Save the file in /files/chat and use ${kind === "import" ? "data_import" : "data_change_many"} with it.` +
        (stays ? ` ${stays[0].toUpperCase()}${stays.slice(1)}.` : ""),
      409
    );
  }

  return { ask, one, fromFile, fromCommand };
}
