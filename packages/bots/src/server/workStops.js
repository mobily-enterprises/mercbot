import { resolveActorId } from "@jskit-ai/kernel/server/actions/actionContributorHelpers";
import { BotsError } from "./botsError.js";

/** What a turn stopped by its person's Stop ends with (D-171), told apart from a hand-over (RunTakenOver) and a failure. */
export class WorkStopped extends Error {
  /** @param {string} what the work, e.g. Bot 12's work in chat 34 */
  constructor(what) {
    super(`${what} was stopped by the person it works for.`);
    this.name = "WorkStopped";
  }
}

/**
 * The person's Stop on a bot's work in a chat (D-171): its replies, goal rounds, routines and watch runs there, as
 * botReplies' replyTurn runs each of them. The Stop marks the run it reaches on that run's own row (agent_runs for a
 * reply, a goal round, a connect follow-up or a held computer's warning turn; bot_routines for a routine's run; app_jobs
 * for an Apps task's), only where it runs for the person asking. The server running a turn reads its mark at the turn's
 * start and at every heartbeat after, and a turn running on the server the Stop reaches stops at once: either way its
 * model call ends there, and a tool call under way is no longer waited for (stopWithTurn), so nothing it would do next
 * runs. The run is then ended by the server holding it, never handed over: a run whose server stopped meanwhile is taken
 * over only to end it the same way.
 * @param {object} dependencies
 * @param {import("./types.js").BotRecords} dependencies.records the chats and the routines
 * @param {{ askStop: Function, stopAsked: Function, anyStoppableIn: Function, limits: { heartbeatMs: number } }} dependencies.runs
 *   the chat's runs (botHistory's), whose heartbeat the turns' looks keep to
 * @param {import("@local/apps/server/types").AppJobs | null} dependencies.jobs apps.jobs, where an Apps task's run is
 */
export function createWorkStops({ records, runs, jobs }) {
  /** The turns running on this server that a Stop reaches, by seat (chat_bots id): each with its person and its stop. */
  const running = new Map();

  /**
   * Keeps a turn stoppable while it runs: `signal` aborts with WorkStopped once its person asked (`stopAsked`, read now
   * and at every heartbeat) or at once when their Stop reaches this server. `end` once the turn is over.
   * @param {{ chat_bot_id: string, user_id: string, id: string, chat_id: string }} seat
   * @param {() => Promise<boolean>} stopAsked
   */
  function watch(seat, stopAsked) {
    const controller = new AbortController();
    const key = String(seat.chat_bot_id);
    const entry = { userId: String(seat.user_id), stop: () => controller.abort(new WorkStopped(`Bot ${seat.id}'s work in chat ${seat.chat_id}`)) };
    if (!running.has(key)) running.set(key, new Set());
    running.get(key).add(entry);
    const look = () => {
      if (controller.signal.aborted) return;
      stopAsked().then(
        (asked) => asked && entry.stop(),
        (error) => console.warn("Looking for its person's Stop of a bot's turn failed; the next heartbeat looks again.", error)
      );
    };
    look();
    const timer = setInterval(look, Number(runs.limits.heartbeatMs));
    timer.unref();
    return {
      signal: controller.signal,
      end() {
        clearInterval(timer);
        running.get(key)?.delete(entry);
        if (!running.get(key)?.size) running.delete(key);
      }
    };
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
    const me = String(resolveActorId(options.context) ?? "");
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

  return Object.freeze({ watch, stop });
}

/**
 * A turn's tools, each of whose calls ends as soon as the turn is stopped (`signal`, D-171), instead of when the call
 * would have: the turn doesn't wait for the computer's step, the command or the app it asked, whose answer comes to
 * nothing. Each call also gets the signal as the model engine's own `abortSignal`, which a fetch can end with.
 * @param {Record<string, { execute?: Function }>} tools
 * @param {AbortSignal | null} signal
 */
export function stopWithTurn(tools, signal) {
  if (!signal) return tools;
  return Object.fromEntries(Object.entries(tools).map(([name, tool]) => {
    if (typeof tool?.execute !== "function") return [name, tool];
    const execute = tool.execute;
    return [name, {
      ...tool,
      execute: (input, context) => {
        if (signal.aborted) return Promise.reject(signal.reason);
        const abortSignal = context?.abortSignal ? AbortSignal.any([context.abortSignal, signal]) : signal;
        return new Promise((resolve, reject) => {
          const stopped = () => reject(signal.reason);
          signal.addEventListener("abort", stopped, { once: true });
          Promise.resolve()
            .then(() => execute(input, { ...context, abortSignal }))
            .then(resolve, reject)
            .finally(() => signal.removeEventListener("abort", stopped));
        });
      }
    }];
  }));
}
