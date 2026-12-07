import { createTool } from "@jskit-ai/agent/server";
import { z } from "zod";
import {
  celSchema,
  calculatedFormulas,
  calculatedOrder,
  dataOnly,
  isCalculated,
  storedFieldIds
} from "@local/apps/shared";
import { readFile } from "node:fs/promises";
import { listInWords } from "@local/account/list-in-words";
import { buildBuilderTools } from "./builderTools.js";
import { BULK_LIMITS, botGateCtx, calculatedNamed, createBulkData, wherePlan } from "./bulkData.js";
import { buildViewTools } from "./viewTools.js";
import { buildTableTools } from "./tableTools.js";
import { buildLayerTools } from "./layerTools.js";

// Apps tools (D-35). Every bot works with the home's records through the data gate, audited as
// that bot. The home's Builder also makes tables, fields and apps (builderTools.js); its app
// changes are drafts a person previews and publishes. No tool publishes, removes or deletes.
const MAX_RECORDS = 50;
// What data_query answers when its limit doesn't say.
const DEFAULT_RECORDS = 20;

/**
 * The server's own failure, never a refusal of the data gate or an app (its words, a script's error): a fault in the code
 * (a TypeError and its kind), the database's error (its severity and routine, its words naming the query), or the
 * database not reached (a connection's system error, a pool with no connection free). It's logged, and the bot reads
 * only that it went wrong, as apps' layer parts treat one (layerParts.js).
 * @param {any} error
 */
const isInternal = (error) =>
  [TypeError, RangeError, ReferenceError, SyntaxError].some((kind) => error instanceof kind) ||
  Boolean(error?.severity && error?.routine) || Boolean(error?.syscall) || error?.name === "KnexTimeoutError";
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
  "field_add",
  "field_rename",
  "field_formula",
  "field_checks",
  "field_remove",
  "script_write",
  "script_save",
  "script_remove",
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
 * @param {boolean} turn.privateChat whether the turn's chat is private: its own folder's files stay in it (D13), so none
 *   goes onto a record, which the whole home reads
 * @param {(path: string) => boolean} [turn.drewPicture] whether make_picture drew the picture at this path in this reply
 * @param {(path: string) => Promise<{ real: string, folder: string }>} turn.fileAt one of the bot's files by its path
 *   (/files/...), as its file tools read it, with the folder it really is in ("chat", "bot", "shared" or "db"): refused
 *   when the bot can't read it
 * @param {(path: string, text: string) => Promise<void>} turn.writeFile writes one of the bot's files by its path, as its
 *   file tools do (a card shows it under the reply): refused where the bot can't write
 * @param {(prompt: string) => Promise<object>} turn.scriptModel asks for a script and its tests: writeScriptRound with the chat
 *   model (tests pass a model stand-in)
 * @param {() => Promise<Array<{ person: string, role: string }> | null>} [turn.chatReaders] everyone who can open the bot's
 *   chat: every gate call of the turn (its data, app_call, app_try, views) reaches a private table only when every one
 *   of them may read it (D-112, bulkData.js botGateCtx)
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
  scriptModel,
  chatReaders = null,
  builderOnly = null
}) {
  const { gate, watches } = apps;
  const { actor, ctx } = botGateCtx({ directory, call, botId, via, chatReaders });
  const bulk = createBulkData({ apps, ctx, call });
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
      return { table: table.key, total: result.total, records: dataOnly(result.records.map((record) => byName(table, record))) };
    } catch (error) {
      return failed(error);
    }
  }
  async function dataCreate({ table, values }) {
    try {
      const info = await tableHere(table);
      return { status: "added", record: byName(info, await gate.create(await ctx(), table, values)) };
    } catch (error) {
      return failed(error);
    }
  }
  async function dataUpdate({ table, id, values }) {
    try {
      const info = await tableHere(table);
      return { status: "changed", record: byName(info, await gate.update(await ctx(), table, id, values)) };
    } catch (error) {
      return failed(error);
    }
  }
  // A file or picture goes onto a record as a copy in the home's Database files (D-130): the bot's own file stays.
  async function dataAttachFile({ table, id, field, path: wanted }) {
    const privateFile = {
      error: "That file is in this private chat, and a record's files are the whole home's. Copy it to /files/shared with transfer_file first, which asks the person, then attach the copy."
    };
    if (privateChat && /^\/files\/chat(?:\/|$)/u.test(String(wanted))) return privateFile;
    try {
      const info = await tableHere(table);
      // Where the file really is decides, whatever its path says ("..", or a link to the chat's folder).
      const { real, folder } = await fileAt(wanted);
      if (privateChat && folder === "chat") return privateFile;
      const upload = { source: real, name: wanted.split("/").pop(), type: "application/octet-stream" };
      return { status: "attached", record: byName(info, await gate.attachFile(await ctx(), table, id, field, upload)) };
    } catch (error) {
      return failed(error);
    }
  }
  async function dataMarkObsolete({ table, id }) {
    try {
      await gate.markObsolete(await ctx(), table, id);
      return { status: "marked obsolete" };
    } catch (error) {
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
    // Decided by its size before any of it is read, as the import's own limit is (bulkData.js parseCsv).
    const file = await fileAt(wanted);
    if (file.stat.size > BULK_LIMITS.csvBytes) throw new Error(`The file is bigger than ${BULK_LIMITS.csvBytes / 1024 / 1024} MB: split it.`);
    return readFile(file.real, "utf8");
  }
  async function dataImport({ table, path: wanted, check_only: dryRun = false }) {
    try {
      return await bulk.importCsv({ table, csv: await csvAt(wanted), file: wanted.split("/").pop(), dryRun });
    } catch (error) {
      return failed(error);
    }
  }
  async function dataChangeMany({ table, path: wanted, check_only: dryRun = false }) {
    try {
      return await bulk.changeCsv({ table, csv: await csvAt(wanted), file: wanted.split("/").pop(), dryRun });
    } catch (error) {
      return failed(error);
    }
  }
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
      const called = await apps.scripts.runTool(slug, tool, input ?? {}, { kind: "bot", botId: String(botId) }, call, { chatReaders });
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
        description: "Change fields of one record. Only the fields given change. A file or picture field is set with data_attach_file.",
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
        description: "Mark a record obsolete: it's hidden but kept, and can be restored. Records are never deleted.",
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
      apps, call, actor, ctx, failed, after, scriptModel, fileAt, privateChat, drewPicture, skillsRead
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
