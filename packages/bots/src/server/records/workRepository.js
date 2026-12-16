import { randomUUID } from "node:crypto";
import { passedOn } from "@jskit-ai/resource-core/shared/callOptions";
import { earliest } from "@local/notices/server/wakeLoop";
import { isId } from "./recordRows.js";

// The bots' queued work (D-15, D-46, D-112): requests between bots, routines, and the request cards in the asking
// chat. A request is asked by a bot in a chat (from_chat_bot_id) of another bot of the home, its card and answer in
// that chat; a routine belongs to a bot in a chat (chat_bot_id) and runs as the person who made it (made_by). Every
// server runs the loops, so each next step is taken with claim() (SKIP LOCKED) in the runner's system context, and
// leases and due times use the database's clock (now()), as they always have, so servers with different clocks agree on
// what is due.

/** A request still being worked on (botRequests.js OPEN). */
export const OPEN_REQUESTS = Object.freeze(["queued", "working", "question", "waiting_approval"]);

/**
 * bot_requests filters beyond its `search: true` fields (the `owns` entry's searchSchema).
 * - due: a step waits (next_step set), its time has come and no server holds its lease;
 * - statuses: one of the listed statuses;
 * - nextStep: the step that waits, or null for none;
 * - stepWaiting: some step waits (next_step set);
 * - leaseHeld: a server holds its step's lease (lease_until set).
 */
export const REQUEST_SEARCH = Object.freeze({
  due: {
    type: "boolean",
    applyFilter(query, _due, { column }) {
      query
        .whereNotNull(column("nextStep"))
        .whereRaw("?? <= now()", [column("runAfter")])
        .where((free) => free.whereNull(column("leaseUntil")).orWhereRaw("?? < now()", [column("leaseUntil")]));
    }
  },
  statuses: { type: "array", actualField: "status", filterOperator: "in" },
  // Asked of one of the bots given: their first hand-offs in a chat they join (seatWindows.js startsFor).
  toBotIds: { type: "array", items: { type: "id" }, actualField: "toBotId", filterOperator: "in" },
  // The first card of its bot's requests in its chat (no request of the same chat to the same bot has an earlier
  // message_id): where a bot joining that chat reads from (seatWindows.js startsFor).
  firstCard: {
    type: "boolean",
    joinSources: { earlier: ({ owned }) => owned.botRequests },
    applyFilter(query, _first, { column, joinSource }) {
      const earlier = joinSource("earlier");
      query.whereNotNull(column("messageId")).whereNotExists(earlier.query
        .whereRaw("?? = ??", [earlier.column("conversationId"), column("conversationId")])
        .whereRaw("?? = ??", [earlier.column("toBotId"), column("toBotId")])
        .whereRaw("?? < ??", [earlier.column("messageId"), column("messageId")]));
    }
  },
  // Asked before the request given (a lower id): a hand-off's thread (botRequests.js threadFor).
  idBelow: {
    type: "id",
    applyFilter(query, id, { column }) {
      query.where(column("id"), "<", String(id));
    }
  },
  nextStep: { type: "string", actualField: "nextStep" },
  stepWaiting: {
    type: "boolean",
    applyFilter(query, _waiting, { column }) {
      query.whereNotNull(column("nextStep"));
    }
  },
  leaseHeld: {
    type: "boolean",
    applyFilter(query, _held, { column }) {
      query.whereNotNull(column("leaseUntil"));
    }
  }
});

/**
 * bot_routines filters beyond its `search: true` fields.
 * - due: switched on, on a schedule, its next run time has come, and no run of it is in progress;
 * - stalled: a run is in progress and its server's lease has lapsed (it stopped beating);
 * - superseded: a stalled run its routine no longer wants: it was paused, or its next run has come
 *   (that run starts afresh, as runs missed while every server was down collapse into one);
 * - nameIs: the name, in any case (findRoutine);
 * - notId: every routine but that one (another of a bot's with a name, changeRoutineOf).
 */
export const ROUTINE_SEARCH = Object.freeze({
  // The routines of the bots in chats given: a chat's, or a bot's in the chats someone may open.
  chatBotIds: { type: "array", items: { type: "id" }, actualField: "chatBotId", filterOperator: "in" },
  // The routines waiting, with no bot, in the chats given (D-197).
  waitingIn: { type: "array", items: { type: "id" }, actualField: "conversationId", filterOperator: "in" },
  // The routines still running of the bots in chats given: what an archived bot or chat pauses.
  enabledIn: {
    type: "array",
    items: { type: "id" },
    applyFilter(query, ids, { column }) {
      query.where(column("enabled"), true).whereIn(column("chatBotId"), ids.map(String));
    }
  },
  // The routines of the bots in chats given with a run in progress: what a person's Stop there reaches (D-172).
  runningIn: {
    type: "array",
    items: { type: "id" },
    applyFilter(query, ids, { column }) {
      query.whereNotNull(column("runId")).whereIn(column("chatBotId"), ids.map(String));
    }
  },
  // Of those, the runs a server is still doing, holding their lease: a run whose server stopped beating (stalled) is
  // nobody's work until another server takes it over, so it never refuses a person's Stop (D-172, as agentTables.js
  // anyStoppableIn leaves a stale reply out).
  workingIn: {
    type: "array",
    items: { type: "id" },
    applyFilter(query, ids, { column }) {
      query.whereNotNull(column("runId")).whereIn(column("chatBotId"), ids.map(String))
        .where((held) => held.whereNull(column("runLeaseUntil")).orWhereRaw("?? >= now()", [column("runLeaseUntil")]));
    }
  },
  // The routines still running that one person made: what their leaving the home pauses.
  enabledMadeBy: {
    type: "id",
    applyFilter(query, id, { column }) {
      query.where(column("enabled"), true).where(column("madeBy"), String(id));
    }
  },
  due: {
    type: "boolean",
    applyFilter(query, _due, { column }) {
      query
        .where(column("enabled"), true)
        .whereNotNull(column("cron"))
        .whereNull(column("runId"))
        .whereRaw("?? <= now()", [column("nextRunAt")]);
    }
  },
  stalled: {
    type: "boolean",
    applyFilter(query, _stalled, { column }) {
      query.whereNotNull(column("runId")).whereRaw("?? < now()", [column("runLeaseUntil")]);
    }
  },
  superseded: {
    type: "boolean",
    applyFilter(query, _superseded, { column }) {
      query.where((wanted) => wanted.where(column("enabled"), false).orWhereRaw("?? <= now()", [column("nextRunAt")]));
    }
  },
  nameIs: {
    type: "string",
    applyFilter(query, name, { column }) {
      query.whereRaw("lower(??) = lower(?)", [column("name"), String(name)]);
    }
  },
  notId: {
    type: "id",
    applyFilter(query, id, { column }) {
      query.whereNot(column("id"), String(id));
    }
  }
});

/** @typedef {import("@jskit-ai/resource-runtime/server/types").ResourceCallOptions} CallOptions */
/** @typedef {import("@jskit-ai/resource-runtime/server/types").ResourceHandle} ResourceHandle */

/**
 * The bots' work: requests, routines and request cards.
 * @param {{ botRequests: ResourceHandle, botRoutines: ResourceHandle, messages: ResourceHandle }} handles the messages
 *   handle is BotRecordsFeature's `messages`
 */
export function createWorkRepository({ botRequests, botRoutines, chatBots, messages: botMessages }) {
  /** The database's now(), as a write's value. */
  const now = () => botRequests.raw("now()");

  /**
   * The database's now() plus some seconds, as a write's value (bound, never built into the SQL).
   * @param {number} seconds
   */
  const secondsFromNow = (seconds) => botRequests.raw("now() + make_interval(secs => ?)", [Number(seconds)]);

  /**
   * One request of the caller's home, or null.
   * @param {string} requestId
   * @param {CallOptions} options
   * @param {object} [filters] what the request must also be (status, the person), compared in the same read
   */
  async function request(requestId, options, filters = {}) {
    const [found = null] = await botRequests.queryAll({ filters: { ...filters, id: String(requestId) } }, options);
    return found;
  }

  /**
   * The newest request matching the filters, or null (openFor).
   * @param {object} filters
   * @param {CallOptions} options
   */
  async function newestRequest(filters, options) {
    const { records } = await botRequests.query({ filters, sort: ["-id"], page: { size: 1 } }, options);
    return records[0] ?? null;
  }

  /**
   * A request a bot in a chat asked another bot for this person that isn't finished yet, or null.
   * @param {{ fromChatBotId: string, toBotId: string, userId: string }} between
   * @param {CallOptions} options
   */
  function openRequestBetween({ fromChatBotId, toBotId, userId }, options) {
    return newestRequest(
      { fromChatBotId: String(fromChatBotId), toBotId: String(toBotId), userId: String(userId), statuses: [...OPEN_REQUESTS] },
      options
    );
  }

  /**
   * A bot's done hand-offs from one chat, asked before `beforeId` when given, newest first, at most `take`: a hand-off's
   * thread (botRequests.js threadFor). One read, by the chat's done requests (ix_bot_requests_chat), of what the thread
   * says of each (its kind, brief and answer), never the steps it kept.
   * @param {{ conversationId: string, toBotId: string, beforeId?: string | null }} where
   * @param {number} take
   * @param {CallOptions} options
   */
  async function doneRequests({ conversationId, toBotId, beforeId = null }, take, options) {
    const filters = { conversationId: String(conversationId), toBotId: String(toBotId), status: "done", ...(beforeId ? { idBelow: String(beforeId) } : {}) };
    const { records } = await botRequests.query({ filters, sort: ["-id"], fields: ["kind", "brief", "answer"], page: { size: take } }, options);
    return records;
  }

  /**
   * Creates a request in the caller's home and answers it.
   * @param {object} fields
   * @param {CallOptions} options
   */
  function createRequest(fields, options) {
    return botRequests.create(fields, options);
  }

  /**
   * Changes a request, while it still matches `filters`, and answers it as it is now; null when it
   * no longer matches (or is gone). `changes` may hold `now()` and `secondsFromNow()` values.
   * @param {string} requestId
   * @param {object} changes
   * @param {CallOptions} options
   * @param {object} [filters] what the stored request must still be, compared under its lock
   */
  async function changeRequest(requestId, changes, options, filters = {}) {
    const [changed = null] = await botRequests.patchWhere({ ...filters, id: String(requestId) }, changes, { ...options, returning: "records" });
    return changed;
  }

  /**
   * The next due request step no other server holds, leased to this server for `leaseSeconds`; null
   * when none is due. Runs in the runner's system context, across every home; the request answers its
   * hidden workspaceId, so its step runs in its own home.
   * @param {number} leaseSeconds
   * @param {CallOptions} options the bot request runner's system context
   */
  function claimRequest(leaseSeconds, options) {
    return botRequests.withTransaction(options, async (txOptions) => {
      const [due] = await botRequests.claim(
        { filters: { due: true }, sort: ["runAfter"], take: 1 },
        { ...txOptions, fields: [...REQUEST_FIELDS, "workspaceId"] }
      );
      if (!due) return null;
      await botRequests.patchWhere({ id: due.id }, { leaseUntil: secondsFromNow(leaseSeconds) }, { ...txOptions, returning: "none" });
      return due;
    });
  }

  /**
   * When the request runner should look again (D-222): the first waiting step's due time or a held step's lease end,
   * whichever comes first, or null when no step waits. One read of the steps that wait (ix_bot_requests_due).
   * @param {CallOptions} options the bot request runner's system context
   * @returns {Promise<Date | null>}
   */
  async function nextRequestDue(options) {
    const [{ free = null, leases = null } = {}] = await botRequests.aggregate({
      measures: { free: { min: "runAfter", where: { leaseUntil: null } }, leases: { min: "leaseUntil" } },
      filters: { stepWaiting: true }
    }, options);
    return earliest(free, leases);
  }

  /**
   * Keeps a step's lease while its turn runs (the heartbeat), only while it is held: a renewal that reaches the database
   * after the step has let go of its lease (it isn't waited for) leaves it let go, so the next step is due at once
   * rather than when a lease no server holds runs out.
   * @param {string} requestId
   * @param {number} seconds
   * @param {CallOptions} options
   */
  async function extendLease(requestId, seconds, options) {
    await botRequests.patchWhere({ id: String(requestId), leaseHeld: true }, { leaseUntil: secondsFromNow(seconds) }, { ...options, returning: "none" });
  }

  /**
   * Merges `patch` into the body of each card (messages of kind bot_request, or a to-do list): the
   * cards in the asking and the asked bot's chats show the same state. The `changed` trigger moves
   * each card's cursor, so open pages read it again.
   * @param {string[]} messageIds
   * @param {object} patch
   * @param {CallOptions} options
   */
  async function patchCards(messageIds, patch, options) {
    if (!messageIds.length) return;
    await botMessages.patchWhere(
      { id: messageIds.map(String) },
      { body: botMessages.raw("?? || ?::jsonb", [botMessages.column("body"), JSON.stringify(patch)]) },
      { ...passedOn(options), returning: "none" }
    );
  }

  /**
   * The next due routine no other server holds, its next run time moved on before it runs,
   * so exactly one server runs it. `nextRunOf(routine)` counts the next time from now, so runs missed
   * while every server was down collapse into one. The run gets its id and a lease of `leaseSeconds`
   * (D-15), which its server renews while it runs. Its last run is set once its bot works (D-132,
   * backgroundRuns.js), not here. The routine answers its hidden workspaceId.
   * @param {(routine: object) => string | Date | null} nextRunOf
   * @param {number} leaseSeconds
   * @param {CallOptions} options the routine runner's system context
   */
  function claimRoutine(nextRunOf, leaseSeconds, options) {
    return botRoutines.withTransaction(options, async (txOptions) => {
      const [due] = await botRoutines.claim(
        { filters: { due: true }, sort: ["nextRunAt"], take: 1 },
        { ...txOptions, fields: [...ROUTINE_FIELDS, "workspaceId"] }
      );
      if (!due) return null;
      const nextRunAt = nextRunOf(due);
      const run = { runId: randomUUID(), runAttempts: 1, runSteps: null, runStopAskedAt: null };
      await botRoutines.patchWhere(
        { id: due.id },
        { nextRunAt, ...run, runLeaseUntil: secondsFromNow(leaseSeconds) },
        { ...txOptions, returning: "none" }
      );
      return { ...due, nextRunAt, ...run };
    });
  }

  /**
   * A routine run whose server stopped (its lease lapsed), taken over by this server with a new run
   * id and lease, so the old server's writes no longer match; it carries on from the steps the run
   * saved (runSteps). A run its routine no longer wants (`superseded`) ends instead, unrun, and is
   * answered with `superseded: true`. Null when no run has stalled.
   * @param {number} leaseSeconds
   * @param {CallOptions} options the routine runner's system context
   */
  function claimStalledRoutine(leaseSeconds, options) {
    return botRoutines.withTransaction(options, async (txOptions) => {
      const [stalled] = await botRoutines.claim(
        { filters: { stalled: true }, sort: ["runLeaseUntil"], take: 1 },
        { ...txOptions, fields: [...ROUTINE_FIELDS, "workspaceId"] }
      );
      if (!stalled) return null;
      const [unwanted] = await botRoutines.queryAll({ filters: { id: stalled.id, superseded: true } }, txOptions);
      if (unwanted) {
        await botRoutines.patchWhere({ id: stalled.id }, NO_RUN, { ...txOptions, returning: "none" });
        return { ...stalled, ...NO_RUN, superseded: true };
      }
      const run = { runId: randomUUID(), runAttempts: Number(stalled.runAttempts) + 1 };
      await botRoutines.patchWhere({ id: stalled.id }, { ...run, runLeaseUntil: secondsFromNow(leaseSeconds) }, { ...txOptions, returning: "none" });
      return { ...stalled, ...run };
    });
  }

  /**
   * Changes a routine's run while this server still holds it (its run id), and answers the routine
   * as it is now; null when another server took the run over, it ended, or the routine is gone.
   * @param {{ id: string, runId: string }} run
   * @param {object} changes
   * @param {CallOptions} options
   */
  async function changeRoutineRun({ id, runId }, changes, options) {
    const [changed = null] = await botRoutines.patchWhere({ id: String(id), runId: String(runId) }, changes, { ...options, returning: "records" });
    return changed;
  }

  /**
   * Keeps a routine run's lease for `seconds` more (the heartbeat); answers whether this server still holds it.
   * @param {{ id: string, runId: string }} run
   * @param {number} seconds
   * @param {CallOptions} options
   */
  async function renewRoutineRun(run, seconds, options) {
    return Boolean(await changeRoutineRun(run, { runLeaseUntil: secondsFromNow(seconds) }, options));
  }

  /**
   * Ends a routine's run held by this server, counting its failures in a row: a failed run adds one,
   * any other starts again from none. Answers the routine as it is now, or null when the run wasn't
   * this server's any more.
   * @param {{ id: string, runId: string }} run
   * @param {{ failed: boolean }} outcome
   * @param {CallOptions} options
   */
  function endRoutineRun(run, { failed }, options) {
    const failures = failed ? botRoutines.raw("?? + 1", [botRoutines.column("failures")]) : 0;
    return changeRoutineRun(run, { ...NO_RUN, failures }, options);
  }

  /**
   * The person's Stop (D-172) on the runs in progress of the routines they made in these seats: each run is marked, for
   * the server holding it to read at its next heartbeat (routineStopAsked). Answers how many it marked.
   * @param {string[]} chatBotIds
   * @param {string} userId
   * @param {CallOptions} options the person's
   */
  async function askRoutineStops(chatBotIds, userId, options) {
    if (!chatBotIds.length) return 0;
    const filters = { runningIn: chatBotIds.map(String), madeBy: String(userId) };
    return Number(await botRoutines.patchWhere(filters, { runStopAskedAt: now() }, { ...options, returning: "count" })) || 0;
  }

  /**
   * Whether the person asked to stop this run of a routine (askRoutineStops), while it is still this run.
   * @param {{ id: string, runId: string }} run
   * @param {CallOptions} options
   */
  async function routineStopAsked({ id, runId }, options) {
    const [run] = await botRoutines.queryAll({ filters: { id: String(id), runId: String(runId) }, fields: ["runStopAskedAt"] }, options);
    return Boolean(run?.runStopAskedAt);
  }

  /**
   * Whether a routine of these seats has a run a server is still doing (workingIn), whoever made it.
   * @param {string[]} chatBotIds
   * @param {CallOptions} options
   */
  async function anyRoutineRunningIn(chatBotIds, options) {
    if (!chatBotIds.length) return false;
    const { records } = await botRoutines.query({ filters: { workingIn: chatBotIds.map(String) }, fields: ["id"], page: { size: 1 } }, options);
    return records.length > 0;
  }

  /**
   * A bot's routines in a chat (its chat_bots id), in id order.
   * @param {string} chatBotId
   * @param {CallOptions} options
   */
  function routinesOf(chatBotId, options) {
    return botRoutines.queryAll({ filters: { chatBotId: String(chatBotId) }, sort: ["id"] }, options);
  }

  /**
   * The routines of the bots in chats given (their chat_bots ids), in id order, as the caller may read them: one read.
   * @param {string[]} chatBotIds
   * @param {CallOptions} options
   */
  async function routinesIn(chatBotIds, options) {
    if (!chatBotIds.length) return [];
    return botRoutines.queryAll({ filters: { chatBotIds: chatBotIds.map(String) }, sort: ["id"] }, options);
  }

  /**
   * Every routine of the home the caller may read (its chat's rule), in id order, in one read: the home's recurring
   * tasks (D-132). With a system context, every routine of its home.
   * @param {CallOptions} options
   */
  async function routinesOfHome(options) {
    // Never a running routine's saved steps (runSteps), which only its run reads.
    const fields = ["chatBotId", "conversationId", "name", "schedule", "enabled", "once", "failures", "nextRunAt", "lastRunAt", "madeBy"];
    return botRoutines.queryAll({ sort: ["id"], fields }, options);
  }

  /**
   * The ids of every routine of the home the caller may read, in id order: a system context's count of a home's
   * recurring tasks (D-132).
   * @param {CallOptions} options
   */
  async function routineIdsOfHome(options) {
    return (await botRoutines.queryAll({ sort: ["id"], fields: ["chatBotId"] }, options)).map((row) => String(row.id));
  }

  /**
   * One routine by id, as the caller may read it (its chat's rule), or null.
   * @param {string} routineId
   * @param {CallOptions} options
   */
  async function routine(routineId, options) {
    if (!isId(routineId)) return null;
    const [found = null] = await botRoutines.queryAll({ filters: { id: String(routineId) } }, options);
    return found;
  }

  /**
   * The routine of a bot in a chat with this name, in any case, or null (findRoutine).
   * @param {string} chatBotId
   * @param {string} name
   * @param {CallOptions} options
   */
  async function routineNamed(chatBotId, name, options) {
    const { records } = await botRoutines.query({ filters: { chatBotId: String(chatBotId), nameIs: String(name) }, sort: ["id"], page: { size: 1 } }, options);
    return records[0] ?? null;
  }

  /**
   * A routine made for a bot in a chat (`fields.chatBotId`), unless the bot already has one of its name there, in any
   * case: answers whether it was made. Its seat is held while the name is checked and the routine written, so two
   * set up at once, on any servers, make one (D-15). The store holds no unique index on the name: copies may already
   * hold two of one name, which an index would refuse to build over.
   * @param {object} fields
   * @param {CallOptions} options
   * @returns {Promise<boolean>}
   */
  async function createRoutine(fields, options) {
    return botRoutines.withTransaction(options, async (txOptions) => {
      await chatBots.lock(String(fields.chatBotId), { ...passedOn(txOptions), lockMode: "noKeyUpdate", fields: ["id"] });
      if (await routineNamed(fields.chatBotId, fields.name, txOptions)) return false;
      await botRoutines.create(fields, { ...txOptions, returning: "none" });
      return true;
    });
  }

  /**
   * Changes a routine and answers it, or null when it is gone.
   * @param {string} routineId
   * @param {object} changes
   * @param {CallOptions} options
   */
  async function changeRoutine(routineId, changes, options) {
    const [changed = null] = await botRoutines.patchWhere({ id: String(routineId) }, changes, { ...options, returning: "records" });
    return changed;
  }

  /**
   * Changes a bot's routine in a chat as changeRoutine does, unless it's renamed to the name of another of the bot's
   * routines there, in any case: answers the routine, null when it is gone, or false for a name taken. The seat is held
   * as createRoutine holds it, so a rename and a routine set up meanwhile never leave two of one name (D-15).
   * @param {string} chatBotId
   * @param {string} routineId
   * @param {object} changes
   * @param {CallOptions} options
   */
  async function changeRoutineOf(chatBotId, routineId, changes, options) {
    return botRoutines.withTransaction(options, async (txOptions) => {
      await chatBots.lock(String(chatBotId), { ...passedOn(txOptions), lockMode: "noKeyUpdate", fields: ["id"] });
      if (changes.name) {
        const filters = { chatBotId: String(chatBotId), nameIs: String(changes.name), notId: String(routineId) };
        if ((await botRoutines.query({ filters, sort: ["id"], page: { size: 1 } }, txOptions)).records.length) return false;
      }
      return changeRoutine(routineId, changes, txOptions);
    });
  }

  /**
   * Pauses every running routine of the bots in chats given, as a person pausing each would, and answers them (an
   * archived bot or chat). One statement, however many.
   * @param {string[]} chatBotIds
   * @param {CallOptions} options
   */
  async function pauseRoutinesIn(chatBotIds, options) {
    if (!chatBotIds.length) return [];
    return botRoutines.patchWhere({ enabledIn: chatBotIds }, { enabled: false, nextRunAt: null }, { ...options, returning: "records" });
  }

  /**
   * Moves every routine of the bots in a chat given to its leader's seat (D-197: only the leader runs routines there),
   * and answers them. One statement, however many.
   * @param {string[]} fromChatBotIds
   * @param {string} toChatBotId
   * @param {CallOptions} options
   */
  async function moveRoutines(fromChatBotIds, toChatBotId, options) {
    if (!fromChatBotIds.length) return [];
    return botRoutines.patchWhere({ chatBotIds: fromChatBotIds.map(String) }, { chatBotId: String(toChatBotId) }, { ...options, returning: "records" });
  }

  /**
   * Parks the routines of the bots in a chat given, whose chat has no bot left (D-197): each waits there with no bot,
   * paused, for the next bot that joins (`takeRoutines`), and is answered. One statement, however many.
   * @param {string[]} chatBotIds
   * @param {string} chatId
   * @param {CallOptions} options
   */
  async function parkRoutines(chatBotIds, chatId, options) {
    if (!chatBotIds.length) return [];
    const parked = { chatBotId: null, conversationId: String(chatId), enabled: false, nextRunAt: null };
    return botRoutines.patchWhere({ chatBotIds: chatBotIds.map(String) }, parked, { ...options, returning: "records" });
  }

  /**
   * The routines of many bots' seats, each seat in its own chat, passed on at once (D-197), each `{ fromChatBotId,
   * toChatBotId }` (to the chat's leader, each as it is, as moveRoutines moves them) or `{ fromChatBotId, waitIn }` (to
   * wait in that chat, paused, with no bot, as parkRoutines parks them): one read of them and one write, however many
   * seats and routines. Answers the routines passed on, in id order, each with the seat it was on (`chatBotId`) and its
   * `name`.
   * @param {Array<{ fromChatBotId: string, toChatBotId?: string, waitIn?: string }>} moves
   * @param {CallOptions} options
   * @returns {Promise<Array<{ id: string, chatBotId: string, name: string }>>}
   */
  async function passRoutinesOn(moves, options) {
    const moveOf = new Map(moves.map((move) => [String(move.fromChatBotId), move]));
    if (!moveOf.size) return [];
    const routines = await botRoutines.queryAll({ filters: { chatBotIds: [...moveOf.keys()] }, sort: ["id"], fields: ["chatBotId", "name"] }, options);
    if (!routines.length) return [];
    await botRoutines.patchMany(routines.map((routine) => {
      const move = moveOf.get(String(routine.chatBotId));
      return move.waitIn != null
        ? { id: String(routine.id), chatBotId: null, conversationId: String(move.waitIn), enabled: false, nextRunAt: null }
        : { id: String(routine.id), chatBotId: String(move.toChatBotId) };
    }), { ...options, returning: "none" });
    return routines.map((routine) => ({ id: String(routine.id), chatBotId: String(routine.chatBotId), name: routine.name }));
  }

  /**
   * The routines waiting in a chat with no bot become its bot's (`chatBotId`, the chat's leader), still paused; answered.
   * @param {string} chatId
   * @param {string} chatBotId
   * @param {CallOptions} options
   */
  function takeRoutines(chatId, chatBotId, options) {
    const taken = { chatBotId: String(chatBotId), conversationId: null };
    return botRoutines.patchWhere({ waitingIn: [String(chatId)] }, taken, { ...options, returning: "records" });
  }

  /** The routines waiting, with no bot, in a chat (D-197), in id order. */
  function waitingIn(chatId, options) {
    return botRoutines.queryAll({ filters: { waitingIn: [String(chatId)] }, sort: ["id"] }, options);
  }

  /** How many routines wait, with no bot, in each of the chats given that has any, by chat id: one read for them all. */
  async function waitingCounts(chatIds, options) {
    if (!chatIds.length) return new Map();
    const rows = await botRoutines.aggregate({ measures: { waiting: { count: "id" } }, groupBy: ["conversationId"], filters: { waitingIn: chatIds.map(String) } }, options);
    return new Map(rows.map((row) => [String(row.conversationId), Number(row.waiting) || 0]));
  }

  /**
   * Pauses every running routine one person made, and answers them: they left the home, and a routine runs as the
   * person who made it (D-112). One statement, however many.
   * @param {string} userId
   * @param {CallOptions} options
   */
  async function pauseRoutinesMadeBy(userId, options) {
    return botRoutines.patchWhere({ enabledMadeBy: String(userId) }, { enabled: false, nextRunAt: null }, { ...options, returning: "records" });
  }

  /**
   * Deletes a routine of a bot in a chat; answers whether one was deleted.
   * @param {string} routineId
   * @param {string} chatBotId
   * @param {CallOptions} options
   */
  async function deleteRoutine(routineId, chatBotId, options) {
    // One waiting with no bot (D-197) is named by its id alone.
    const filters = chatBotId == null ? { id: String(routineId) } : { id: String(routineId), chatBotId: String(chatBotId) };
    const deleted = await botRoutines.deleteWhere(filters, { ...options, returning: "count" });
    return Number(deleted) > 0;
  }

  return Object.freeze({
    /** One transaction for several work writes (a request and its two cards): `withTransaction(options, (txOptions) => ...)`. */
    withTransaction: botRequests.withTransaction,
    now,
    secondsFromNow,
    request,
    newestRequest,
    openRequestBetween,
    doneRequests,
    createRequest,
    changeRequest,
    claimRequest,
    nextRequestDue,
    extendLease,
    patchCards,
    claimRoutine,
    claimStalledRoutine,
    changeRoutineRun,
    renewRoutineRun,
    endRoutineRun,
    askRoutineStops,
    routineStopAsked,
    anyRoutineRunningIn,
    routinesOf,
    routinesIn,
    routinesOfHome,
    routineIdsOfHome,
    routine,
    routineNamed,
    createRoutine,
    changeRoutine,
    changeRoutineOf,
    pauseRoutinesIn,
    moveRoutines,
    parkRoutines,
    passRoutinesOn,
    takeRoutines,
    waitingIn,
    waitingCounts,
    pauseRoutinesMadeBy,
    deleteRoutine
  });
}

// What a claimed request and routine read: every stored field, as a plain read answers them.
const REQUEST_FIELDS = Object.freeze([
  "answer", "attempts", "brief", "chain", "conversationId", "createdAt", "deadlineAt", "depth", "fromChatBotId", "kind",
  "language", "lastError", "leaseUntil", "messageId", "nextStep", "parentId", "question", "questions", "reply", "runAfter", "status",
  "steps", "timeZone", "toBotId", "turnId", "turns", "updatedAt", "userId"
]);
const ROUTINE_FIELDS = Object.freeze([
  "chatBotId", "createdAt", "cron", "enabled", "failures", "feeds", "instructions", "lastRunAt", "madeBy", "name", "nextRunAt", "once", "runAttempts",
  "runId", "runLeaseUntil", "runSteps", "schedule", "timezone"
]);
/** A routine with no run in progress. */
const NO_RUN = Object.freeze({ runId: null, runAttempts: 0, runLeaseUntil: null, runSteps: null, runStopAskedAt: null });
