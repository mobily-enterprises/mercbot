import { startWakeLoop } from "@local/notices/server/wakeLoop";
import { nextRunAt } from "./routineSchedule.js";
import { RUN_LEASE, handOverRuns, keepLease, tellHandedOver } from "./runLease.js";
import { loggedFailure } from "./modelFailures.js";

// How many routines a server runs at once. A run holds its routine by RUN_LEASE.
const CONCURRENCY = 2;

/** What a server that handed routines over says, and every routine runner listens to (tellHandedOver). */
const ROUTINES_HANDED_OVER = "routines";

/**
 * The routine's next run time, or null when its schedule can't say (it stops): the first after now and after the run
 * just claimed, which was due by the database's clock (D-15), so a server whose own clock is behind never sets the run
 * it claimed as the next one, due again at once.
 */
function nextRunOf(routine) {
  try {
    const claimed = Date.parse(routine.nextRunAt);
    const after = Number.isFinite(claimed) && claimed > Date.now() ? new Date(claimed) : new Date();
    return nextRunAt(routine.cron, routine.timezone, after);
  } catch {
    return null;
  }
}

/**
 * Runs due routines. Every server runs this loop; a due routine is claimed in one
 * transaction with SKIP LOCKED, and its next run time moves on before the run starts, so exactly
 * one server runs it (D-15). Runs missed while every server was down collapse into one catch-up
 * run, because the next time is always counted from now. Routines of every home
 * are claimed in the routine runner's system context; each claimed routine answers its home
 * (workspaceId), where its run works.
 *
 * A run holds its routine with a lease this loop renews while it runs, and stops at its next step
 * once this server can't be sure it still holds it (runLease.js keepLease). When nothing is due, the
 * loop takes over a run whose server stopped (its lease lapsed) and runs it again under a new run
 * id, from the steps it saved; the stopped server's result is never posted (D-59). A routine's runs fall due on whole
 * minutes (its five-field cron), so the loop looks just past each minute (wakeLoop.js onTheMinute, D-222), and at once
 * when a run ends or another server hands its runs over; a stopped server's run is taken over within the minute after its
 * lease ends.
 * @param {object} dependencies
 * @param {import("./types.js").WorkRepository} dependencies.work
 * @param {(reason: string) => object} dependencies.systemContext the bots' system context
 * @param {import("@local/notices/server/types").Notices} [dependencies.notices] how a stopping server's handed-over
 *   runs are told, and heard
 * @param {(routine: object, signal: AbortSignal) => Promise<void>} dependencies.run runs one claimed routine
 *   until `signal`, its lease's, aborts
 */
export function startRoutineRunner({ work, systemContext, notices, run }) {
  let active = 0;
  /** @type {Map<Promise<void>, import("./types.js").RunningRun>} */
  const running = new Map();
  let stopped = false;

  const options = () => ({ context: systemContext("routine runner") });

  /** A due routine, or else a run a stopped server left; a run its routine no longer wants ends unrun. */
  async function claim() {
    const due = await work.claimRoutine(nextRunOf, RUN_LEASE.seconds, options());
    if (due) return due;
    for (;;) {
      const stalled = await work.claimStalledRoutine(RUN_LEASE.seconds, options());
      if (!stalled?.superseded) return stalled;
    }
  }

  /** Claims what it can; the next look is just past the next whole minute, or sooner when woken. */
  async function look() {
    if (!stopped) await claimWhileFree();
    return null;
  }

  /** Claims and starts routines while this server has room for them and any is due. */
  async function claimWhileFree() {
    while (!stopped && active < CONCURRENCY) {
      const routine = await claim();
      if (!routine) break;
      active += 1;
      const held = keepLease(() => work.renewRoutineRun(routine, RUN_LEASE.seconds, options()), `Routine ${routine.id} ("${routine.name}")`);
      const job = Promise.resolve()
        .then(() => run(routine, held.signal))
        // A run that fails in its chat's turn says so there (backgroundRuns.js); one that fails before or after it is
        // said here, and its lease runs out for another run to try it again.
        .catch((error) => console.error(`Routine ${routine.id} ("${routine.name}") failed: ${loggedFailure(error)}. Its lease runs out, and another run tries it again.`))
        .finally(() => {
          held.stop();
          active -= 1;
          running.delete(job);
          // Room for the next due routine, if one waits.
          loop.wake();
        });
      running.set(job, { lease: held, release: () => work.changeRoutineRun(routine, { runLeaseUntil: work.now() }, options()) });
    }
  }

  const loop = startWakeLoop({ look, onTheMinute: true });
  // Another server handed its runs over as it stopped: they're claimed here at once.
  const unsubscribe = notices?.subscribe(ROUTINES_HANDED_OVER, "all", () => loop.wake()) ?? (() => {});

  /**
   * Shutting down: claim nothing more, and hand the runs in progress over at once (handOverRuns), waiting for none to
   * finish: the server that takes one over, told so, posts its result instead of this one.
   * The drain's time is never waited out.
   */
  async function drain() {
    stopped = true;
    unsubscribe();
    await loop.stop();
    await tellHandedOver(notices, ROUTINES_HANDED_OVER, await handOverRuns(running));
  }

  return Object.freeze({
    drain,
    looked: loop.looked
  });
}
