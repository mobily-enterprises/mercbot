import { agentResources } from "@jskit-ai/agent-runtime/server";
import { isLostDuplicateInsertRace } from "@jskit-ai/database-runtime/shared";

// @jskit-ai/agent-runtime's tables, with the columns mercbot adds: a run also knows its bot and the
// person it answers (D-112); a goal its home, bot and person. Runs, goals and commands are keyed by the
// bot in the chat (chat_bots.id) as the runtime's conversation id, and summaries by the chat. agent-runtime
// declares them system tables: only their owner's system context reaches them, never a request's.
const AGENT_TABLES = agentResources({
  columns: {
    // The step the run is on, as its status line says it (stepLine.js), and when it started saying so: every page of the
    // chat shows it, also one opened while the run works.
    runs: {
      bot_id: { type: "id", required: true },
      user_id: { type: "id", required: true, search: true },
      doing: { type: "string", noTrim: true, nullable: true },
      doing_at: { type: "dateTime", nullable: true },
      // Whether its person may stop it (D-172): a reply, a goal round, a connect follow-up, a held computer's warning
      // turn; not a request's step nor a discussion's turn, which their cards stop. And when they asked it to.
      stoppable: { type: "boolean", search: true },
      stop_asked_at: { type: "dateTime", nullable: true }
    },
    goals: {
      workspace_id: { type: "id", required: true },
      bot_id: { type: "id", required: true },
      user_id: { type: "id", required: true }
    }
  }
});

/** The agent tables in an owns list: runs, goals, summaries, the summary queue and commands. */
export const AGENT_TABLE_RESOURCES = Object.freeze(Object.values(AGENT_TABLES));

/** What a run whose reply is posted keeps of its turn: nothing to carry on, and no step to show. */
const SETTLED = Object.freeze({ steps: null, input: null, doing: null, doing_at: null });

/**
 * agent-runtime's runs (createRuns) whose claim first looks: a run there and still beating answers busy without an
 * insert. Its own claim inserts the run and reads a refused duplicate as busy, but json-rest-api logs every refused
 * insert at error level ("Error in POST method") before the claim handles it, and a request's step or a goal round
 * tries a busy bot again every few seconds, so each try logged an error while the bot worked. A run whose server
 * stopped beating, and a free slot, are claimed by agent-runtime as before, the database deciding: a run that ends
 * between the look and the claim is at worst tried again, as any busy one is.
 * @param {import("@jskit-ai/agent-runtime/server/types").AgentRuns} runs
 * @param {import("@jskit-ai/resource-runtime/server/types").ResourceHandle} agentRuns the runs' handle
 * @param {Readonly<{ context: object }>} options the owner's system context
 */
export function lookingRuns(runs, agentRuns, options) {
  /** The seat's run as a claim finds it: "none", "stale" (its server stopped beating) or "running". */
  async function runState(conversationId) {
    const id = String(conversationId);
    if (!(await agentRuns.get(id, { fields: ["id"] }, { ...options, missing: "skip" }))) return "none";
    const filters = { id, staleFor: Number(runs.limits.staleSeconds) };
    const { records: stale } = await agentRuns.query({ filters, fields: ["id"], page: { size: 1 } }, options);
    return stale.length ? "stale" : "running";
  }
  /**
   * Which of the seats `conversationIds` (chat_bots ids, from chats the caller may open) have a turn under way that's
   * still beating, each with the step it's on and the person it works for (whose Stop ends it, D-172):
   * `{ status, at, forUserId }`. A run shows from its turn's first words (stepLine.js)
   * until its reply is posted (settle): not while a bot decides whether to join in (D-129), which shows nothing. One
   * read, and a second only when one is found, for any number of seats.
   * @param {string[]} conversationIds
   * @returns {Promise<Map<string, { status: string | null, at: string | null, forUserId: string }>>}
   */
  async function working(conversationIds) {
    const ids = [...new Set(conversationIds.map(String))];
    if (!ids.length) return new Map();
    const read = await agentRuns.queryAll({ filters: { id: ids }, fields: ["id", "doing", "doing_at", "user_id"] }, options);
    // readable-check: allow narrow-in-query - every row: one run at most per seat shown, and agent-runtime's runs have no filter for a step said
    const found = read.filter((run) => run.doing);
    if (!found.length) return new Map();
    const stale = await agentRuns.queryAll({
      filters: { id: found.map((run) => String(run.id)), staleFor: Number(runs.limits.staleSeconds) },
      fields: ["id"]
    }, options);
    const gone = new Set(stale.map((run) => String(run.id)));
    return new Map(found.filter((run) => !gone.has(String(run.id))).map((run) => [
      String(run.id),
      { status: run.doing, at: run.doing_at ? new Date(run.doing_at).toISOString() : null, forUserId: String(run.user_id) }
    ]));
  }
  /** The runs' own system context in a caller's transaction (txOptions), which the handle joins. */
  const joined = (txOptions) => ({ ...txOptions, context: options.context, missing: "skip" });
  // A write whose row nobody reads back: the UPDATE alone, no read of the row it wrote.
  const written = (txOptions) => ({ ...joined(txOptions), returning: "none" });
  /**
   * In the transaction that posts a person's reply (txOptions): its run's steps and input go, so a run whose reply was
   * posted is never carried on again, even when its server stops before freeing it just after (release), and its step,
   * so a page opened meanwhile shows the reply and no bot working.
   */
  async function settle(conversationId, txOptions) {
    await agentRuns.patch(String(conversationId), SETTLED, written(txOptions));
  }
  /** The step a run that isn't a person's reply is on (a goal round's, a request's), as its status line says it. */
  async function show(conversationId, words, at) {
    await agentRuns.patch(String(conversationId), { doing: words, doing_at: at }, { ...options, missing: "skip", returning: "none" });
  }
  /**
   * A person's reply's hold on its run, from just after its claim (botReplies.js runReply): the run is the reply's while
   * it's the one that claim started (started_at), since a server that takes it over (this one stalled past the
   * staleness) starts it again. Each write locks the run's row and goes through only while the reply holds it, and
   * answers whether it did, so a reply whose run was taken over keeps, posts and frees nothing.
   */
  async function hold(conversationId) {
    const id = String(conversationId);
    // What the claim left on it, read once: when it started, and the steps and input a reply carries on from (saved).
    const claimed = await agentRuns.get(id, { fields: ["started_at", "steps", "input"] }, { ...options, missing: "skip" });
    const start = claimed ? new Date(claimed.started_at).getTime() : NaN;
    const now = () => agentRuns.raw("now()");
    async function holds(txOptions) {
      const run = await agentRuns.lock(id, { ...joined(txOptions), fields: ["started_at"] });
      return Boolean(run) && new Date(run.started_at).getTime() === start;
    }
    const whileHeld = (write) => agentRuns.withTransaction(options, async (txOptions) => {
      if (!(await holds(txOptions))) return false;
      await write(txOptions);
      return true;
    });
    return Object.freeze({
      /** Its heartbeat. */
      beat: () => whileHeld((txOptions) => agentRuns.patch(id, { heartbeat_at: now() }, written(txOptions))),
      /** What it had saved when it was claimed (runs.saved's answer, read with the hold): carried on from, or none. */
      saved: claimed ? { steps: claimed.steps, input: claimed.input } : undefined,
      /** Its steps so far, and what started it. */
      save: (steps, input) => whileHeld((txOptions) => agentRuns.patch(id, { steps, input, heartbeat_at: now() }, written(txOptions))),
      /** The step it's on, as its status line says it, since `at`. */
      show: (words, at) => whileHeld((txOptions) => agentRuns.patch(id, { doing: words, doing_at: at }, written(txOptions))),
      /** In the transaction that posts its reply (txOptions): its steps, input and step go, as settle's do. */
      settle: async (txOptions) => {
        if (!(await holds(txOptions))) return false;
        await agentRuns.patch(id, SETTLED, written(txOptions));
        return true;
      },
      release: () => whileHeld((txOptions) => agentRuns.delete(id, joined(txOptions))),
      /**
       * Its server is stopping, the reply stopped with its steps kept: the run is stale at once (its heartbeat long
       * past), so another server carries it on now, not once the staleness has passed.
       */
      handOver: () => whileHeld((txOptions) => agentRuns.patch(id, { heartbeat_at: agentRuns.raw("to_timestamp(0)") }, written(txOptions)))
    });
  }
  /**
   * Claims the seat's one turn at a time for `owner` (its bot, its person, whether they may stop it). A run whose server
   * stopped (its heartbeat stale) is taken over by agent-runtime with that stale row's own columns, so they are this
   * claim's again here, before its turn shows anywhere: its person's Stop (D-172) and none asked of the turn before. A
   * seat with no run gets a new one, inserted here with the owner's columns and no Stop asked, so nothing more is
   * written; one another server inserted meanwhile (and may have handed over at once) goes the first way.
   * @param {string} conversationId
   * @param {{ bot_id: string, user_id: string, stoppable?: boolean }} owner
   */
  async function claim(conversationId, owner) {
    const found = await runState(conversationId);
    if (found === "running") return false;
    const own = { ...owner, stoppable: Boolean(owner.stoppable) };
    if (found === "none" && (await insertRun(conversationId, own))) return true;
    if (!(await runs.claim(conversationId, own))) return false;
    await agentRuns.patch(String(conversationId), { ...own, stop_asked_at: null }, { ...options, missing: "skip", returning: "none" });
    return true;
  }
  /** A new run for the seat, as agent-runtime's claim inserts one; false when the seat has one already. */
  async function insertRun(conversationId, own) {
    try {
      await agentRuns.create({ ...own, id: String(conversationId) }, { ...options, returning: "none" });
      return true;
    } catch (error) {
      if (!isLostDuplicateInsertRace(error, options)) throw error;
      return false;
    }
  }
  /**
   * The person's Stop (D-172) on the turns they may stop in these seats: each is marked, for the server running it to
   * read at its next heartbeat (stopAsked). Only the person a turn works for reaches it. Answers how many it marked.
   * @param {string[]} conversationIds
   * @param {string} userId
   */
  async function askStop(conversationIds, userId) {
    if (!conversationIds.length) return 0;
    const filters = { id: conversationIds.map(String), user_id: String(userId), stoppable: true };
    return Number(await agentRuns.patchWhere(filters, { stop_asked_at: agentRuns.raw("now()") }, { ...options, returning: "count" })) || 0;
  }
  /** Whether the person asked to stop the seat's turn (askStop). */
  async function stopAsked(conversationId) {
    const run = await agentRuns.get(String(conversationId), { fields: ["stop_asked_at"] }, { ...options, missing: "skip" });
    return Boolean(run?.stop_asked_at);
  }
  /**
   * Whether a turn a person may stop is under way in any of these seats, whoever it works for: one whose server stopped
   * beating isn't, as nobody's to protect until another server takes it over. Two counts, together: the seats'
   * stoppable runs, and those of them gone stale.
   */
  async function anyStoppableIn(conversationIds) {
    if (!conversationIds.length) return false;
    const stoppable = { id: conversationIds.map(String), stoppable: true };
    const counted = (filters) => agentRuns.aggregate({ measures: { n: { count: "*" } }, filters }, options)
      .then(([row]) => Number(row?.n || 0));
    const [all, stale] = await Promise.all([counted(stoppable), counted({ ...stoppable, staleFor: Number(runs.limits.staleSeconds) })]);
    return all > stale;
  }
  return Object.freeze({
    ...runs,
    claim,
    settle,
    show,
    working,
    hold,
    askStop,
    stopAsked,
    anyStoppableIn
  });
}
