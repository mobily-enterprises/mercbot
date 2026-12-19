import { BotsError } from "./botsError.js";
import { RunTakenOver } from "./runLease.js";
import { signedInId } from "./records/recordRows.js";

/** What a turn stopped by its person's Stop ends with (D-172), told apart from a hand-over (RunTakenOver) and a failure. */
class WorkStopped extends Error {
  /** @param {string} what the work, e.g. Bot 12's work in chat 34 */
  constructor(what) {
    super(`${what} was stopped by the person it works for.`);
    this.name = "WorkStopped";
  }
}

/**
 * The person's Stop on a bot's work in a chat (D-172): its replies, goal rounds, routines and watch runs there, as
 * botReplies' replyTurn runs each of them. The Stop marks the run it reaches on that run's own row (agent_runs for a
 * reply, a goal round, a connect follow-up or a held computer's warning turn; bot_routines for a routine's run; app_jobs
 * for an Apps task's), only where it runs for the person asking. The server running a turn reads its mark at the turn's
 * start and at every heartbeat after, and a turn running on the server the Stop reaches stops at once: either way its
 * model call ends there, and a tool call under way is no longer waited for (stopWithTurn), so nothing it would do next
 * runs. The run is then ended by the server holding it, never handed over: a run whose server stopped meanwhile is taken
 * over only to end it the same way.
 * @param {object} dependencies
 * @param {import("./types.js").BotRecords} dependencies.records the chats and the routines
 * @param {{ askStop: Function, stopAsked: Function, anyStoppableIn: Function, settle: Function,
 *   limits: { heartbeatMs: number } }} dependencies.runs the chat's runs (botHistory's), whose heartbeat the turns' looks
 *   keep to
 * @param {import("@local/apps/server/types").AppJobs | null} dependencies.jobs apps.jobs, where an Apps task's run is
 * @param {(seat: object, messages: object[], options: object) => Promise<object[]>} dependencies.say chatSeats' say
 * @param {{ operationsFor: Function }} dependencies.goals the seats' goals, one of which a stopped turn pauses
 */
export function createWorkStops({ records, runs, jobs, say, goals }) {
  /** The turns running on this server that a Stop reaches, by seat (chat_bots id): each with its person and its stop. */
  const running = new Map();

  /**
   * Keeps a turn stoppable while it runs: `signal` aborts with WorkStopped once its person asked (`stopAsked`, read now,
   * `looked` once read, and at every heartbeat) or at once when their Stop reaches this server. `end` once the turn is
   * over.
   * @param {{ chat_bot_id: string, user_id: string, id: string, chat_id: string }} seat
   * @param {() => Promise<boolean>} stopAsked
   */
  function watch(seat, stopAsked) {
    const controller = new AbortController();
    const key = String(seat.chat_bot_id);
    const entry = { userId: String(seat.user_id), stop: () => controller.abort(new WorkStopped(`Bot ${seat.id}'s work in chat ${seat.chat_id}`)) };
    if (!running.has(key)) running.set(key, new Set());
    running.get(key).add(entry);
    const look = () => (controller.signal.aborted
      ? Promise.resolve()
      : stopAsked().then(
        (asked) => asked && entry.stop(),
        (error) => console.warn("Looking for its person's Stop of a bot's turn failed; the next heartbeat looks again.", error)
      ));
    const looked = look();
    const timer = setInterval(look, Number(runs.limits.heartbeatMs));
    timer.unref();
    return {
      signal: controller.signal,
      looked,
      end() {
        clearInterval(timer);
        running.get(key)?.delete(entry);
        if (!running.get(key)?.size) running.delete(key);
      }
    };
  }

  /**
   * A turn's Stop as replyTurn runs it, when its person may stop it (`stopAsked`, its run's mark; null for a request's
   * step or a discussion's turn): `signal` ends its model call at the Stop as at its own `ending`, `tools` end with it
   * (stopWithTurn), `started` throws the Stop once the turn's first look found one, so a turn already stopped makes no
   * model call, `stopped` says whether it was, and `end` once the turn is over.
   * @param {{ chat_bot_id: string, user_id: string, id: string, chat_id: string }} seat
   * @param {{ stopAsked: (() => Promise<boolean>) | null, ending: AbortSignal | undefined, tools: object }} turn
   */
  function forTurn(seat, { stopAsked, ending, tools }) {
    if (!stopAsked) {
      return {
        signal: ending,
        tools,
        stopped: () => false,
        started: async () => {},
        end: () => {}
      };
    }
    const stops = watch(seat, stopAsked);
    return {
      signal: ending ? AbortSignal.any([ending, stops.signal]) : stops.signal,
      tools: stopWithTurn(tools, stops.signal),
      stopped: () => stops.signal.aborted,
      async started() {
        await stops.looked;
        if (stops.signal.aborted) throw stops.signal.reason;
      },
      end: stops.end
    };
  }

  /**
   * A turn its person stopped, ended by the server holding its run: what its tools already did stays (`run.before`, their
   * lines), then one line says who stopped it; nothing it would have said, and no card it would have shown, is posted.
   * A routine's or an Apps task's run (`checkpoint`) ends unfailed, a reply's run gives up what would carry it on, so
   * nobody carries it on, and a goal open in the seat pauses, so no round takes the work up again: the person asks to
   * carry on when they want it. A reply's or a goal round's job is dropped with it: its open to-do list shows it stopped
   * and is no longer the bot's (currentTodos), and its job notes are cleared, so the next turn's state note doesn't take
   * it up again; a routine's or a task's run has no to-do list or notes of its own, and leaves the seat's job alone.
   * Answers the messages posted.
   * @param {object} seat
   * @param {{ before: object[] }} run the turn's tools' run (turnTools)
   * @param {{ checkpoint: import("./types.js").RunCheckpoint | null, replyRun: object | null, checkpointed: boolean,
   *   call: import("./types.js").CallOptions }} turn
   */
  async function ended(seat, run, { checkpoint, replyRun, checkpointed, call }) {
    const name = (await records.chats.names([seat.user_id], call)).get(seat.user_id) || "The person it worked for";
    // Who stopped it and whose work it was (`by`, `botId`), for the line the bot reads in its history (toModelHistory).
    const line = {
      kind: "event",
      role: "system",
      body: {
        text: "Stopped",
        detail: `${name} stopped ${seat.name}'s work here before it finished.`,
        stopped: true,
        by: name,
        botId: String(seat.id),
        // A Stop of the person's own request drops the bot's job (dropJob), which the bot then reads (toModelHistory).
        ...(checkpointed ? { dropped: true } : {})
      }
    };
    const appended = await records.chats.withTransaction(call, async (txOptions) => {
      const ending = checkpoint ? await checkpoint.settle(txOptions, { failed: false }) : [];
      if (replyRun) {
        if (!(await replyRun.settle(txOptions))) throw new RunTakenOver(`Bot ${seat.id}'s reply in chat ${seat.chat_id}`);
      } else if (checkpointed) {
        await runs.settle(seat.chat_bot_id, txOptions);
      }
      if (checkpointed) await dropJob(String(seat.chat_bot_id), txOptions);
      return say(seat, [...run.before, line, ...ending], txOptions);
    });
    if (checkpointed) {
      await goals.operationsFor(seat).update({ action: "pause" })
        .catch((error) => console.warn("Pausing the goal of a stopped turn failed; its next round runs.", error));
    }
    return appended;
  }

  /**
   * The stopped job, dropped with its turn: the bot's open to-do card in the seat is marked stopped (it shows so, and is
   * no longer the list it works on), and its job notes are cleared.
   * @param {string} chatBotId
   * @param {import("./types.js").CallOptions} txOptions
   */
  async function dropJob(chatBotId, txOptions) {
    const planning = records.turns.planning(txOptions);
    const card = await planning.currentTodos(chatBotId);
    if (card?.body.items.some((item) => item.status !== "done")) await records.work.patchCards([card.id], { stopped: true }, txOptions);
    await planning.setJobNotes(chatBotId, []);
  }

  /**
   * The person's Stop in a chat they can open (the route's): every turn of its bots running for them there is marked
   * and, on this server, stopped at once. Refused (403) when the work going on there is only other people's: only the
   * person a bot works for stops it. Answers how many runs it reached; none when nothing was running.
   * @param {string} chatId
   * @param {import("./types.js").CallOptions} options the person's request
   * @returns {Promise<{ stopped: number }>}
   */
  async function stop(chatId, options) {
    const me = signedInId(options);
    const chat = await records.chats.get(String(chatId), options);
    const seats = (await records.chats.bots(chat.id, options)).map((bot) => String(bot.chat_bot_id));
    if (!me || !seats.length) return { stopped: 0 };
    const marked = await Promise.all([
      runs.askStop(seats, me),
      records.work.askRoutineStops(seats, me, options),
      jobs ? jobs.askStops(seats, me, options) : 0
    ]);
    for (const seat of seats) {
      for (const entry of running.get(seat) ?? []) if (entry.userId === me) entry.stop();
    }
    const stopped = marked.reduce((sum, count) => sum + count, 0);
    if (stopped) return { stopped };
    const others = await Promise.all([
      runs.anyStoppableIn(seats),
      records.work.anyRoutineRunningIn(seats, options),
      jobs ? jobs.anyRunningIn(seats, options) : false
    ]);
    if (others.some(Boolean)) {
      throw new BotsError(403, "Only the person a bot is working for can stop it.", { code: "bots_stop_not_yours" });
    }
    return { stopped: 0 };
  }

  return Object.freeze({
    forTurn,
    ended,
    stop
  });
}

/**
 * A turn's tools, each of whose calls ends as soon as the turn is stopped (`signal`, D-172), instead of when the call
 * would have: the turn doesn't wait for the computer's step, the command or the app it asked, whose answer comes to
 * nothing. Each call also gets the signal as the model engine's own `abortSignal`, which a fetch can end with.
 * @param {Record<string, { execute: Function }>} tools
 * @param {AbortSignal} signal
 */
function stopWithTurn(tools, signal) {
  return Object.fromEntries(Object.entries(tools).map(([name, tool]) => [name, {
    ...tool,
    execute: (input, context) => {
      if (signal.aborted) return Promise.reject(signal.reason);
      const abortSignal = context?.abortSignal ? AbortSignal.any([context.abortSignal, signal]) : signal;
      return new Promise((resolve, reject) => {
        const stopped = () => reject(signal.reason);
        signal.addEventListener("abort", stopped, { once: true });
        Promise.resolve()
          .then(() => tool.execute(input, { ...context, abortSignal }))
          .then(resolve, reject)
          .finally(() => signal.removeEventListener("abort", stopped));
      });
    }
  }]));
}
