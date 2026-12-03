import { passedOn } from "@jskit-ai/resource-runtime/server";

// The bots' command runs (shell_runs), each a home's (D-47): the shell's own writes of a run it
// started, the sweep that stops runs whose server went away, and the reads a bot's tools make in
// their own call's home. The shell's writes and the sweep run on no request, so they use this
// feature's system context: a run's for the home it runs in, the sweep's for every home. The
// database's clock (now()) times the heartbeats, as every server reads them.

const RUN_FIELDS = Object.freeze([
  "chatBotId", "userId", "why", "script", "server", "status", "exitCode", "output", "changed", "background",
  "startedAt", "finishedAt", "heartbeatAt"
]);

/** How many ended runs the hourly sweep deletes in one go (removeOld). */
const REMOVE_BATCH = 1000;

/** The statuses of a run that has ended. */
const ENDED = Object.freeze(["done", "failed", "stopped"]);

/**
 * The search entries shell_runs' owns entry adds: runs whose heartbeat is older than some seconds (a run's last heartbeat
 * is when it ended, finish); runs started before a time; the running runs of the bots in chats given (the working
 * folders' sweep, D-184).
 */
export const SHELL_RUN_FILTERS = Object.freeze({
  runningIn: {
    type: "array",
    items: { type: "id" },
    applyFilter(query, ids, { column }) {
      query.where(column("status"), "running").whereIn(column("chatBotId"), ids.map(String));
    }
  },
  heartbeatOlderThan: {
    type: "integer",
    applyFilter(query, seconds, { column }) {
      query.whereRaw("?? < now() - make_interval(secs => ?)", [column("heartbeatAt"), Number(seconds)]);
    }
  },
  startedBefore: {
    type: "string",
    applyFilter(query, before, { column }) {
      query.whereRaw("?? < ?::timestamptz", [column("startedAt"), String(before)]);
    }
  }
});

/**
 * A run as the shell's callers read it: the snake_case shell_runs row (bots botLoops.js and
 * commandTools.js). Its bot and chat are its chat_bots row's (records.directory.seatPlaceOf).
 * @param {Record<string, any>} record
 * @param {string | number} workspaceId the run's home
 */
function asRunRow(record, workspaceId) {
  return {
    id: String(record.id),
    workspace_id: String(workspaceId),
    chat_bot_id: String(record.chatBotId),
    user_id: record.userId == null ? null : String(record.userId),
    why: record.why,
    script: record.script,
    server: record.server,
    status: record.status,
    exit_code: record.exitCode ?? null,
    output: record.output,
    changed: record.changed,
    background: record.background,
    started_at: record.startedAt,
    finished_at: record.finishedAt ?? null,
    heartbeat_at: record.heartbeatAt
  };
}

/**
 * @param {object} dependencies
 * @param {object} dependencies.shellRuns the shell_runs handle
 * @param {(reason: string) => object} dependencies.systemContext the feature's system scope
 */
export function createShellRuns({ shellRuns, systemContext }) {
  /** The options of the shell's own writes of a run, in the home it runs in. */
  function inHome(workspaceId) {
    return { context: systemContext("start, beat and finish a bot's command runs in the home they run in").forWorkspace(String(workspaceId)) };
  }

  /** A new run of a bot in a chat (its chat_bots id), running: its row. */
  async function begin(workspaceId, { chatBotId, userId, why, script, server }) {
    const record = await shellRuns.create({ chatBotId: String(chatBotId), userId, why, script, server }, inHome(workspaceId));
    return asRunRow(record, workspaceId);
  }

  /** A running run's heartbeat and output so far. */
  function beat(row, output) {
    return shellRuns.patchWhere(
      { id: row.id, status: "running" },
      { heartbeatAt: shellRuns.raw("now()"), output },
      { ...inHome(row.workspace_id), returning: "none" }
    );
  }

  /** A run's ending, written once while it is still running: its row, or null when the sweep stopped it first. */
  async function finish(row, { status, exitCode, output, changed }) {
    const [ended] = await shellRuns.patchWhere(
      { id: row.id, status: "running" },
      { status, exitCode, output, changed, finishedAt: shellRuns.raw("now()"), heartbeatAt: shellRuns.raw("now()") },
      { ...inHome(row.workspace_id), returning: "records" }
    );
    return ended ? asRunRow(ended, row.workspace_id) : null;
  }

  /** The run went on in the background. */
  function inBackground(row) {
    return shellRuns.patch(row.id, { background: true }, { ...inHome(row.workspace_id), returning: "none", missing: "skip" });
  }

  /**
   * Runs whose server stopped heartbeating, in every home: marked stopped once, here or on any
   * other server. Answers their rows.
   */
  async function stopStale(staleSeconds) {
    const system = { context: systemContext("stop the command runs whose server stopped heartbeating, in every home") };
    const ids = await shellRuns.patchWhere(
      { status: "running", heartbeatOlderThan: Number(staleSeconds) },
      { status: "stopped", finishedAt: shellRuns.raw("now()") },
      { ...system, returning: "ids" }
    );
    if (!ids.length) return [];
    const stopped = await shellRuns.queryAll({ filters: { id: ids }, fields: [...RUN_FIELDS, "workspaceId"] }, system);
    return stopped.map((record) => asRunRow(record, record.workspaceId));
  }

  /**
   * When the first running run, in every home, goes stale: its last heartbeat plus `staleSeconds`, by the database's
   * clock, or null with none running (ix_shell_runs_status).
   * @param {number} staleSeconds
   * @returns {Promise<Date | null>}
   */
  async function nextStale(staleSeconds) {
    const system = { context: systemContext("read when the first running command run, in every home, goes stale") };
    const [{ last = null } = {}] = await shellRuns.aggregate({ measures: { last: { min: "heartbeatAt" } }, filters: { status: "running" } }, system);
    return last == null ? null : new Date(new Date(last).getTime() + Number(staleSeconds) * 1000);
  }

  /**
   * The runs, in every home, that ended more than `days` ago: deleted with their whole outputs (D-48, D-218), as the
   * hourly sweep removes those, so a command's record is gone when its output is. Answers how many went.
   * @param {number} days
   */
  async function removeOld(days) {
    const system = { context: systemContext("delete the command runs that ended over a week ago, with their outputs, in every home") };
    const heartbeatOlderThan = Math.round(Number(days) * 86400);
    let removed = 0;
    // A status at a time, oldest first, so ix_shell_runs_status (status, heartbeat_at) reads only the runs a batch
    // deletes; a batch at a time, each its own short transaction, however many have built up.
    for (const status of ENDED) {
      for (;;) {
        const batch = await shellRuns.queryAll(
          { filters: { status, heartbeatOlderThan }, sort: ["heartbeatAt"], fields: ["id"], take: REMOVE_BATCH },
          system
        );
        if (!batch.length) break;
        removed += await shellRuns.deleteWhere(
          { id: batch.map((record) => String(record.id)), status, heartbeatOlderThan },
          { ...system, returning: "count", chunkSize: REMOVE_BATCH }
        );
        if (batch.length < REMOVE_BATCH) break;
      }
    }
    return removed;
  }

  /**
   * Whether a command of the home that started before `before` (an ISO time) is still running: a move of the home's
   * files waits for it, as it may still write there (D-80).
   */
  async function runningBefore(workspaceId, before) {
    const found = await shellRuns.queryAll(
      { filters: { status: "running", startedBefore: before }, fields: ["id"], take: 1 },
      inHome(workspaceId)
    );
    return found.length > 0;
  }

  /**
   * Whether a command of one bot in a chat (its chat_bots id) is running, on any server: its working folder isn't emptied
   * while it does (D-184).
   */
  async function running(chatBotId) {
    const found = await shellRuns.queryAll(
      { filters: { chatBotId: String(chatBotId), status: "running" }, fields: ["id"], take: 1 },
      { context: systemContext("see whether a bot's command still runs before emptying its working folder") }
    );
    return found.length > 0;
  }

  /**
   * Which of these bots in their chats (chat_bots ids) have a command running, on any server: the hourly sweep's one
   * question for all the working folders it would empty (D-184).
   * @param {Array<string | number>} chatBotIds
   * @returns {Promise<Set<string>>}
   */
  async function runningAmong(chatBotIds) {
    const ids = [...new Set(chatBotIds.map(String))];
    if (!ids.length) return new Set();
    const found = await shellRuns.queryAll(
      { filters: { runningIn: ids }, fields: ["chatBotId"] },
      { context: systemContext("see which bots' commands still run before the sweep empties their working folders") }
    );
    return new Set(found.map((record) => String(record.chatBotId)));
  }

  /** One run of the call's home, or null. */
  async function find(runId, options) {
    const id = String(runId ?? "");
    if (!/^\d+$/u.test(id)) return null;
    const record = await shellRuns.get(id, { fields: RUN_FIELDS }, { ...passedOn(options), missing: "skip" });
    return record ? { ...record, id: String(record.id) } : null;
  }

  /**
   * A run of one bot in a chat (its chat_bots id) in the call's home, for reading its whole output (bots commandTools.js).
   * @param {string} runId
   * @param {string} chatBotId
   * @param {object} options
   * @returns {Promise<{ id: string, chatBotId: string, output: string, status: string } | null>}
   */
  async function commandOutput(runId, chatBotId, options) {
    const id = String(runId ?? "");
    if (!/^\d+$/u.test(id) || chatBotId == null || !/^\d+$/u.test(String(chatBotId))) return null;
    const [record] = await shellRuns.queryAll(
      { filters: { id, chatBotId: String(chatBotId) }, fields: ["chatBotId", "output", "status"] },
      passedOn(options)
    );
    if (!record) return null;
    return { id: String(record.id), chatBotId: String(record.chatBotId), output: record.output, status: record.status };
  }

  return Object.freeze({
    begin,
    beat,
    finish,
    inBackground,
    stopStale,
    nextStale,
    removeOld,
    runningBefore,
    running,
    runningAmong,
    find,
    commandOutput
  });
}
