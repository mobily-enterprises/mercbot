import { startWakeLoop } from "@local/notices/server/wakeLoop";
import { RUN_LEASE, RunTakenOver, handOverRuns, keepLease, tellHandedOver } from "./runLease.js";

// How many tasks a server runs at once. A task is held by RUN_LEASE.
const CONCURRENCY = 2;

/**
 * Runs tasks that Apps queues for bots (D-35): watch runs and button hand-offs, from app_jobs.
 * Every server runs this loop; a task is claimed in one transaction with SKIP LOCKED, so exactly
 * one server runs it (D-15). A task is marked running, under its own run id and with a lease this
 * loop renews, before it starts; the task stops at its next step once this server can't be sure it
 * still holds it (runLease.js keepLease). When none is queued, the loop takes over a task whose server
 * stopped (its lease lapsed) and runs it again from the steps it saved; only the server holding the
 * run writes its result and its end (D-59). The notice a queued task sends wakes the loop; otherwise it sleeps until the
 * first queued task's due time or a running one's lease end, at most a minute (wakeLoop.js, D-222). Jobs of every home are
 * claimed in the app job runner's system context; each claimed job answers its home (workspaceId),
 * where its run works.
 * @param {object} dependencies
 * @param {import("@local/apps/server/types").AppJobs} dependencies.jobs apps.jobs
 * @param {(reason: string) => object} dependencies.systemContext the bots' system context
 * @param {import("@local/notices/server/types").Notices} dependencies.notices
 * @param {(job: object, signal: AbortSignal) => Promise<void>} dependencies.run runs one claimed task until `signal`,
 *   its lease's, aborts; it throws RunTakenOver when the task stopped for its lease
 */
export function startAppJobRunner({ jobs, systemContext, notices, run }) {
  let active = 0;
  /** @type {Map<Promise<void>, import("./types.js").RunningRun>} */
  const running = new Map();
  let stopped = false;

  /** A queued task, or else one a stopped server left. */
  const claim = () => jobs.withTransaction({ context: systemContext("app job runner") }, async (txOptions) =>
    (await jobs.claimNext(txOptions, RUN_LEASE.seconds)) || jobs.claimStalled(txOptions, RUN_LEASE.seconds));

  /** The job's own home, where its end is written. */
  const inHome = (job) => ({ context: systemContext("app job runner").forWorkspace(job.workspaceId) });

  /**
   * Claims what it can, then answers when to look again: when a task falls due or a lease ends, or, with no room for
   * more, nothing (a task's end wakes the loop). A failure (the database unreachable) has the loop try again soon.
   */
  async function look() {
    if (stopped) return null;
    await claimWhileFree();
    return active < CONCURRENCY ? jobs.nextDue({ context: systemContext("app job runner") }) : null;
  }

  /** Claims and starts tasks while this server has room for them and any is queued. */
  async function claimWhileFree() {
    while (!stopped && active < CONCURRENCY) {
      const job = await claim();
      if (!job) break;
      active += 1;
      const held = keepLease(() => jobs.renew(job, RUN_LEASE.seconds, inHome(job)), `Task ${job.id}`);
      // A run that ended with its result has already written its end; this one then changes nothing.
      // One stopped for its lease (RunTakenOver) is left to the server that carries it on.
      const work = Promise.resolve()
        .then(() => run(job, held.signal))
        .then(() => "done", (error) => {
          if (error instanceof RunTakenOver) return null;
          // Marked failed for its app; why goes to the log, where the server's people can see it.
          console.error(`Apps task ${job.id} failed:`, error);
          return "failed";
        })
        .then((status) => status && jobs.finish(job, status, inHome(job)))
        .finally(() => {
          held.stop();
          active -= 1;
          running.delete(work);
          loop.wake();
        });
      running.set(work, { lease: held, release: () => jobs.release(job, inHome(job)) });
    }
  }

  const loop = startWakeLoop({ look, failed: (error) => console.warn("Claiming Apps' tasks failed; the runner tries again shortly.", error) });
  const unsubscribe = notices.subscribe("apps-jobs", "all", () => loop.wake());

  /**
   * Shutting down: claim nothing more, and hand the tasks in progress over at once (handOverRuns), waiting for none to
   * finish, then tell the other servers (Apps' own "apps-jobs" notice, which their runners tick on).
   * The drain's time is never waited out.
   */
  async function drain() {
    stopped = true;
    unsubscribe();
    await loop.stop();
    await tellHandedOver(notices, "apps-jobs", await handOverRuns(running));
  }

  return Object.freeze({
    drain,
    looked: loop.looked
  });
}
