import { retryLostInsertRace } from "@jskit-ai/database-runtime/shared";
import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { WAKE_MS } from "./wakeLimits.js";

// A chat's computer's starts (D-280): each start from asleep is a row of computer_starts, on whichever server runs it,
// with the phase it's in as its steps run (computerManager.js), whether it's cold, and how long it took and how it ended.
// The live view shows the phase and the time since the start began from it, so a reload or another server shows the
// same; the time a start is expected to take is measured from the recent ones; and the row is the start's claim across
// servers, so a computer has one start under way and a person's Retry is taken once.

// What a start that failed in words meant for no one shows its people (startWords): its own words may name this
// server's folders or a tool's output (a profile that wouldn't unpack, a folder it couldn't make), and go to the log.
export const START_FAILED = "The computer couldn't start.";

/** A start's phases, in the order its steps run (computerManager.js). */
export const START_PHASES = Object.freeze(["waking", "sandbox", "desktop", "tools"]);
// What a start is expected to take is the median of the last 20 that started, of its kind (cold or warm), across all
// servers; with fewer than 5 measured there's no number, and the stated bound says when it's taking longer than usual.
const MEASURED = 20;
const FEWEST = 5;
const STATED_MS = Object.freeze({ cold: 2 * 60000, warm: 60000 });
// A start still under way after this isn't: a start ends, started or failed, within its wake's limit, and a wait for room
// is inside it; its server stopped without ending it.
const LONGEST_START_MS = WAKE_MS + 2 * 60000;

/** computer_starts' search entries beyond its table's own: the starts under way (`running: true`) or ended. */
export const START_FILTERS = Object.freeze({
  running: Object.freeze({
    type: "boolean",
    applyFilter(query, running, { column }) {
      if (running) query.whereRaw("?? is null", [column("endedAt")]);
      else query.whereRaw("?? is not null", [column("endedAt")]);
    }
  })
});

/**
 * What a start of its kind is expected to take, from `durations` (milliseconds, the recent starts that started):
 * `minutes`, their median rounded up to the minute, or null with fewer than 5; and `boundMs`, past which it's taking
 * longer than usual: those minutes, or the stated bound (2 minutes cold, 1 warm) without a number.
 * @param {number[]} durations
 * @param {boolean} cold
 * @returns {{ minutes: number | null, boundMs: number }}
 */
export function expectedStart(durations, cold) {
  const measured = durations.filter((ms) => Number.isFinite(ms) && ms >= 0).toSorted((a, b) => a - b);
  if (measured.length < FEWEST) return { minutes: null, boundMs: cold ? STATED_MS.cold : STATED_MS.warm };
  const middle = Math.floor(measured.length / 2);
  const median = measured.length % 2 ? measured[middle] : (measured[middle - 1] + measured[middle]) / 2;
  const minutes = Math.max(1, Math.ceil(median / 60000));
  return { minutes, boundMs: minutes * 60000 };
}

/** A start that isn't recorded (its chat is gone, or the database didn't take it): its phases go nowhere. */
export const UNRECORDED_START = Object.freeze({
  id: null,
  phase: async () => {},
  end: async () => {}
});

/**
 * A start's run on the server running it (computerManager.js): `begun` (begin's handle) that a person's Retry, or its
 * server stopping, can stop. `phase(name)` records the step beginning, or, once stopped, refuses it, so the start goes
 * no further; `halted` rejects when it's stopped; `end(error)` records it started, failed, or as its stop ended it:
 * retried by a Retry's, abandoned by its server stopping (`stop(reason)`, a reason marked `abandoned`). A record that
 * can't be written is said in the log: the computer starts the same either way.
 * @param {{ phase: (name: string) => Promise<void>, end: (error: Error | null, outcome?: string) => Promise<void> }} begun
 */
export function stoppableRun(begun) {
  const retried = () => Object.assign(new Error("A Retry started the computer again."), { retried: true });
  const recorded = (writing) => Promise.resolve(writing).catch((error) => console.warn("Recording a computer's start failed.", error?.message));
  const outcomeOf = (error) => (error?.retried ? "retried" : error?.abandoned ? "abandoned" : error ? "failed" : "started");
  let halt = null;
  let reason = null;
  const halted = new Promise((_resolve, reject) => {
    halt = reject;
  });
  halted.catch(() => {});
  const run = {
    stopped: false,
    halted,
    async phase(name) {
      if (run.stopped) throw reason;
      await recorded(begun.phase(name));
    },
    end: (error) => recorded(begun.end(error, outcomeOf(error))),
    stop(why = retried()) {
      run.stopped = true;
      reason = why;
      halt(why);
    }
  };
  return run;
}

/**
 * What a start that failed with `error` shows the computer's people: a refusal's own words (an AppError), or a failure
 * said in their words (toldPeople, wakeLimits.js); any other failure as START_FAILED, its own words told in the log.
 * @param {string} computerId
 * @param {Error} error
 */
function startWords(computerId, error) {
  if (error instanceof AppError || error?.toldPeople) return error.message;
  console.warn(`Computer ${computerId} didn't start: ${error?.message || error}`);
  return START_FAILED;
}

/**
 * A start of `computer` on the server running it (computerManager.js), claimed in the database and its phases recorded as
 * its steps begin: `cold` while that server hasn't loaded the toolbox yet. Another start of it under way on another
 * server refuses this one (409 computer_starting) before anything changes. A Retry stops it (`computer.run.stop()`):
 * what it opened is put away at once, and it ends retried, asleep with no error, for the next start; its server stopping
 * stops it the same way, ending abandoned.
 * @param {object} computer the manager's entry for the computer
 * @param {{ starts: { begin: Function }, cold: boolean, withTime: Function, start: Function, teardown: Function,
 *   setState: Function }} manager
 */
export async function startRecorded(computer, { starts, cold, withTime, start, teardown, setState }) {
  const begun = await starts.begin(computer.computerId, { cold });
  if (!begun) throw new AppError(409, "This chat's computer is already starting.", { code: "computer_starting" });
  const run = stoppableRun(begun);
  computer.run = run;
  setState(computer, "waking", { error: "" });
  // A start stopped while its step ran fails once that step ends, so its time's first block is let go, never kept.
  const launching = withTime(computer.computerId, async () => {
    await start(computer);
    if (run.stopped) await run.halted;
  });
  computer.launching = launching.catch(() => {});
  try {
    await Promise.race([launching, run.halted]);
  } catch (error) {
    await teardown(computer);
    const stopped = error.retried || error.abandoned;
    const words = stopped ? "" : startWords(computer.computerId, error);
    await run.end(stopped ? error : Object.assign(new Error(words), { toldPeople: true }));
    setState(computer, "asleep", { error: words });
    throw error;
  }
  await run.end(null);
  setState(computer, "awake");
  return computer;
}

/**
 * @param {object} dependencies
 * @param {Record<string, any>} dependencies.resources the computer feature's handles
 * @param {() => { context: object }} dependencies.system the computer feature's system context, as call options
 * @param {(computerId: string, options: object) => Promise<string | null>} dependencies.homeOf the computer's chat's home
 * @param {(serverId: string, options: object) => Promise<object | null>} dependencies.liveServer the server, if it's alive
 * @param {() => number} [dependencies.clock] the time starts are measured by
 */
export function createComputerStarts({ resources, system, homeOf, liveServer, clock = Date.now }) {
  const { computerStarts: starts } = resources;
  // A start's own writes change it only while it's under way: one a Retry's new start ended stays as that ended it.
  const whileRunning = () => ({ ...system(), onlyIf: { endedAt: null }, missing: "skip", returning: "none" });

  /**
   * A start of the computer begins on `serverId`, claimed in the database: its handle, which records each phase as its
   * step starts (`phase(name)`) and how it ended (`end(error, outcome)`); or null while another start of it is under way
   * on a live server. A start still recorded under way whose server is gone, that has run past any start's limit, or that
   * a person's Retry took, is ended first (abandoned, or retried).
   * @param {string} computerId
   * @param {{ serverId: string, cold: boolean }} start
   */
  async function begin(computerId, { serverId, cold }) {
    const key = String(computerId);
    const options = system();
    const startedAt = clock();
    const id = await retryLostInsertRace(options, () => starts.withTransaction(options, async (txOptions) => {
      const [running] = await starts.queryAll({
        filters: { conversationId: key, running: true },
        take: 1,
        fields: ["serverId", "startedAt", "retryClaimedAt", "phase"]
      }, txOptions);
      if (running) {
        const over = startedAt - Date.parse(running.startedAt) > LONGEST_START_MS;
        if (!running.retryClaimedAt && !over && (await liveServer(running.serverId, txOptions))) return null;
        await starts.patch(running.id, {
          endedAt: new Date(startedAt).toISOString(),
          outcome: running.retryClaimedAt ? "retried" : "abandoned"
        }, { ...txOptions, onlyIf: { endedAt: null }, missing: "skip", returning: "none" });
      }
      const workspaceId = await homeOf(key, txOptions);
      if (!workspaceId) return "";
      return starts.create({
        conversationId: key,
        workspaceId,
        serverId: String(serverId),
        cold: Boolean(cold),
        phase: START_PHASES[0],
        phases: [{ phase: START_PHASES[0], ms: 0 }],
        startedAt: new Date(startedAt).toISOString()
      }, { ...txOptions, returning: "id" });
    }));
    if (id === null) return null;
    if (id === "") return UNRECORDED_START;
    const phases = [{ phase: START_PHASES[0], ms: 0 }];
    return Object.freeze({
      id: String(id),
      /** The start's step `phase` begins now. */
      async phase(phase) {
        phases.push({ phase, ms: clock() - startedAt });
        await starts.patch(id, { phase, phases: [...phases] }, whileRunning());
      },
      /**
       * The start ended: started, or failed with `error`'s words; `outcome` says otherwise ("retried": a Retry stopped
       * it). A start already ended (a Retry's new start ended it) stays as it was.
       */
      async end(error = null, outcome = error ? "failed" : "started") {
        const at = clock();
        await starts.patch(id, {
          endedAt: new Date(at).toISOString(),
          outcome,
          durationMs: Math.max(0, Math.round(at - startedAt)),
          error: error ? String(error.message || error) : ""
        }, whileRunning());
      }
    });
  }

  /**
   * What the computer's live view shows of its latest start: the one under way (its `phase`, whether it's `cold`, when it
   * started and the time by this server's clock now, what one of its kind is expected to take, and whether a Retry took
   * it), or the one that failed and no Retry took yet (`failed`, with its `error`); null for any other.
   * @param {string} computerId
   */
  async function shown(computerId) {
    const [latest] = await starts.queryAll({
      filters: { conversationId: String(computerId) },
      sort: ["-id"],
      take: 1,
      fields: ["phase", "cold", "startedAt", "endedAt", "outcome", "error", "retryClaimedAt"]
    }, system());
    if (!latest) return null;
    const running = latest.endedAt == null;
    const failed = latest.outcome === "failed" && !latest.retryClaimedAt;
    if (!running && !failed) return null;
    const { minutes, boundMs } = running ? await expected(Boolean(latest.cold)) : { minutes: null, boundMs: 0 };
    return {
      id: String(latest.id),
      phase: latest.phase,
      step: START_PHASES.indexOf(latest.phase) + 1,
      steps: START_PHASES.length,
      cold: Boolean(latest.cold),
      startedAt: new Date(latest.startedAt).toISOString(),
      now: new Date(clock()).toISOString(),
      expectedMinutes: minutes,
      boundMs,
      retrying: running && Boolean(latest.retryClaimedAt),
      failed,
      error: failed ? latest.error : ""
    };
  }

  /** What a start of its kind (`cold` or warm) is expected to take, from the last 20 that started on any server. */
  async function expected(cold) {
    const recent = await starts.queryAll({
      filters: { cold, outcome: "started" },
      sort: ["-endedAt"],
      take: MEASURED,
      fields: ["durationMs"]
    }, system());
    return expectedStart(recent.map((row) => Number(row.durationMs)), cold);
  }

  /**
   * A person's Retry of the computer's start `startId`, taken once across servers: true for the one Retry that took it,
   * while it's under way or after it failed; false when another took it first, or it isn't this computer's, or it
   * started.
   * @param {string} computerId
   * @param {string} startId
   */
  async function claimRetry(computerId, startId) {
    if (!/^\d+$/u.test(String(startId))) return false;
    const found = await starts.get(String(startId), { fields: ["conversationId", "outcome", "retryClaimedAt"] }, { ...system(), missing: "skip" });
    if (!found || String(found.conversationId) !== String(computerId) || found.retryClaimedAt) return false;
    if (found.outcome != null && found.outcome !== "failed") return false;
    const taken = await starts.patch(String(startId), { retryClaimedAt: new Date(clock()).toISOString() }, {
      ...system(),
      onlyIf: { retryClaimedAt: null, outcome: found.outcome ?? null },
      missing: "skip",
      returning: "id"
    });
    return taken != null;
  }

  /** The starts `serverId` had under way when it stopped (it's starting again): ended, abandoned. */
  function abandonServer(serverId) {
    return starts.patchWhere(
      { serverId: String(serverId), running: true },
      { endedAt: new Date(clock()).toISOString(), outcome: "abandoned" },
      { ...system(), returning: "none" }
    );
  }

  return Object.freeze({
    begin,
    shown,
    expected,
    claimRetry,
    abandonServer
  });
}

/**
 * The starts a server's computers make (D-280), as its manager begins them: each claimed in the database for this server
 * (`serverId()`, null until it registered: unrecorded meanwhile), and each phase and its end told to every page showing
 * the computer, as its state is. A start the database didn't take starts the same, unrecorded; one refused because
 * another start of the computer is under way is null.
 * @param {{ starts: ReturnType<typeof createComputerStarts>, notices: { publish: Function }, serverId: () => string | null }} dependencies
 */
export function toldStarts({ starts, notices, serverId }) {
  const told = (computerId) => notices.publish("computer", computerId, {})
    .catch((error) => console.warn("Publishing a computer's start failed; screens catch up on their next read.", error?.message));
  return {
    async begin(computerId, { cold }) {
      if (!serverId()) return UNRECORDED_START;
      const run = await starts.begin(computerId, { serverId: serverId(), cold }).catch((error) => {
        console.warn(`Computer ${computerId}'s start couldn't be recorded; it starts unrecorded.`, error?.message);
        return UNRECORDED_START;
      });
      if (!run || run === UNRECORDED_START) return run;
      return {
        id: run.id,
        phase: async (phase) => {
          await run.phase(phase);
          await told(computerId);
        },
        end: async (error, outcome) => {
          await run.end(error, outcome);
          await told(computerId);
        }
      };
    }
  };
}
