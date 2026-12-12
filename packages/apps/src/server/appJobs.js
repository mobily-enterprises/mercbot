import { randomUUID } from "node:crypto";
import { passedOn } from "@jskit-ai/resource-runtime/server";
import { earliest } from "@local/notices/server/wakeLoop";

// What the bots' app job runner reads of a claimed job: every field, and the home it runs in.
const JOB_FIELDS = Object.freeze([
  "id",
  "workspaceId",
  "kind",
  "botId",
  "chatBotId",
  "userId",
  "watchId",
  "title",
  "prompt",
  "status",
  "runAfter",
  "claimedAt",
  "finishedAt",
  "createdAt",
  "runId",
  "attempts",
  "leaseUntil",
  "steps",
  "appId"
]);

// The app jobs apps' scripts queue for bots and pictures (D-136): the bots' runner does them as AI work, not as a chat.
export const AI_KINDS = new Set(["ai_batch", "ai_picture"]);

/**
 * Finished jobs are kept for this month and the twelve before it, as recurring tasks' days are (Q14, account's
 * retention.js `DAILY_MONTHS`); queued and running ones for as long as they wait or run.
 */
export const JOBS_KEPT_MONTHS = 13;
/** Finished jobs deleted at a time, so no delete holds many rows at once. */
const JOBS_PER_DELETE = 1000;

/** The first moment (UTC) of the oldest month finished jobs are kept for, as of `at`. */
export function jobsKeptFrom(at) {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() - (JOBS_KEPT_MONTHS - 1), 1)).toISOString();
}

/**
 * App jobs (D-15): tasks apps queue for bots (queueTask), which the bots' app job runner claims on
 * every server and runs once, in its own system context. A running job holds a lease its server
 * renews; a job whose server stopped (its lease lapsed) is taken over by another server under a new
 * run id, so only one server's ending is written (D-59).
 * @param {object} dependencies
 * @param {import("@jskit-ai/resource-runtime/server/types").ResourceHandle} dependencies.appJobs the apps
 *   feature's app_jobs handle
 */
export function createAppJobs({ appJobs }) {
  /** @type {(options: object, work: (txOptions: object) => Promise<any>) => Promise<any>} */
  const withTransaction = (options, work) => appJobs.withTransaction(options, work);

  /** Whether a claimed job is AI work, which the bots' runner does as such, not in a chat. */
  const isAiWork = (job) => AI_KINDS.has(job.kind);

  /** The database's now() plus some seconds, as a write's value. */
  const secondsFromNow = (seconds) => appJobs.raw("now() + make_interval(secs => ?)", [Number(seconds)]);

  /**
   * Takes the first job matching `filters`, in id order, with SKIP LOCKED, and marks it running in
   * the caller's transaction under a new run id with a lease of `leaseSeconds`; null when none.
   */
  async function take(filters, leaseSeconds, txOptions) {
    const [job] = await appJobs.claim({ filters, sort: ["id"], take: 1 }, { ...txOptions, fields: JOB_FIELDS });
    if (!job) return null;
    const run = { status: "running", runId: randomUUID(), attempts: Number(job.attempts || 0) + 1 };
    const claimedAt = job.status === "running" ? job.claimedAt : new Date().toISOString();
    await appJobs.patchWhere({ id: String(job.id) }, { ...run, claimedAt, leaseUntil: secondsFromNow(leaseSeconds) }, { ...txOptions, returning: "none" });
    return { ...job, ...run, claimedAt };
  }

  /**
   * The next queued job that is due, in id order, taken with SKIP LOCKED and marked running in the
   * caller's transaction; null when there is none.
   * @param {object} txOptions
   * @param {number} leaseSeconds
   */
  const claimNext = (txOptions, leaseSeconds) => take({ status: "queued", due: true }, leaseSeconds, txOptions);

  /**
   * A running job whose server stopped renewing its lease, taken over in the caller's transaction
   * (a new run id and lease, one more attempt); it carries on from the steps it saved. Null when none.
   * @param {object} txOptions
   * @param {number} leaseSeconds
   */
  const claimStalled = (txOptions, leaseSeconds) => take({ stalled: true }, leaseSeconds, txOptions);

  /**
   * When the runner should look again (D-222): the first queued job's due time or a running job's lease end, whichever
   * comes first, or null when no job is queued or running. One read, by the jobs' status (ix_app_jobs_due).
   * @param {object} options the runner's system context
   * @returns {Promise<Date | null>}
   */
  async function nextDue(options) {
    const [{ queued = null, leases = null } = {}] = await appJobs.aggregate({
      measures: { queued: { min: "runAfter", where: { status: "queued" } }, leases: { min: "leaseUntil", where: { status: "running" } } },
      filters: { open: true }
    }, passedOn(options));
    return earliest(queued, leases);
  }

  /**
   * Changes a running job while its run is still this server's; answers whether it was.
   * @param {{ id: string, runId: string }} job
   * @param {object} changes
   * @param {object} options
   */
  async function changeRun(job, changes, options) {
    const changed = await appJobs.patchWhere(
      { id: String(job.id), runId: String(job.runId), status: "running" },
      changes,
      { ...passedOn(options), returning: "count" }
    );
    return Number(changed) > 0;
  }

  /**
   * Keeps a job's lease for `seconds` more (the heartbeat); answers whether this server still holds it.
   * @param {{ id: string, runId: string }} job
   * @param {number} seconds
   * @param {object} options
   */
  const renew = (job, seconds, options) => changeRun(job, { leaseUntil: secondsFromNow(seconds) }, options);

  /**
   * Hands a job's run over at once (its lease ends now), when its server is stopping.
   * @param {{ id: string, runId: string }} job
   * @param {object} options
   */
  const release = (job, options) => changeRun(job, { leaseUntil: appJobs.raw("now()") }, options);

  /**
   * Keeps the steps a job's run has taken so far, so a server that takes it over carries on from them.
   * @param {{ id: string, runId: string }} job
   * @param {object[]} steps
   * @param {object} options
   */
  async function saveSteps(job, steps, options) {
    await changeRun(job, { steps }, options);
  }

  /**
   * A job's end, "done" or "failed", if its run is still this server's; answers whether it was.
   * It never throws: a job that can't be marked stays running until its lease lapses.
   * @param {{ id: string, runId: string }} job
   * @param {"done" | "failed"} status
   * @param {object} options
   */
  const finish = (job, status, options) =>
    changeRun(job, {
      status,
      finishedAt: new Date().toISOString(),
      leaseUntil: null,
      // AI work keeps its items (their texts already dropped), for the app's Logic tab to show how far it got (D-136).
      ...(isAiWork(job) ? {} : { steps: null })
    }, options).catch(() => false);

  /**
   * The person's Stop (D-172) on the running tasks of the bots in chats given that run for them: each is marked, for
   * the server running it to read at its next heartbeat (stopAsked). Answers how many it marked.
   * @param {string[]} chatBotIds
   * @param {string} userId
   * @param {object} options the person's
   */
  async function askStops(chatBotIds, userId, options) {
    if (!chatBotIds.length) return 0;
    const filters = { runningIn: chatBotIds.map(String), userId: String(userId) };
    return Number(await appJobs.patchWhere(filters, { stopAskedAt: appJobs.raw("now()") }, { ...passedOn(options), returning: "count" })) || 0;
  }

  /**
   * Whether the person asked to stop a job's run (askStops), while it is still this server's.
   * @param {{ id: string, runId: string }} job
   * @param {object} options
   */
  async function stopAsked(job, options) {
    const filters = { id: String(job.id), runId: String(job.runId), status: "running" };
    const [run] = await appJobs.queryAll({ filters, fields: ["stopAskedAt"] }, passedOn(options));
    return Boolean(run?.stopAskedAt);
  }

  /**
   * Whether a task of the bots in chats given is running on a server still doing it (workingIn), whoever it runs for.
   * @param {string[]} chatBotIds
   * @param {object} options
   */
  async function anyRunningIn(chatBotIds, options) {
    if (!chatBotIds.length) return false;
    const { records } = await appJobs.query({ filters: { workingIn: chatBotIds.map(String) }, fields: ["id"], page: { size: 1 } }, passedOn(options));
    return records.length > 0;
  }

  /**
   * AI work that can't go on (D-136): failed now, with why in words for the app's people, if its run is still this
   * server's; the runner's own finish then changes nothing.
   * @param {{ id: string, runId: string }} job
   * @param {string} error
   * @param {object} options
   */
  const fail = (job, error, options) =>
    changeRun(job, { status: "failed", error: String(error).slice(0, 1000), finishedAt: new Date().toISOString(), leaseUntil: null }, options);

  /**
   * Deletes, in every home the options reach, the finished jobs (done or failed) from before the months they're kept
   * (jobsKeptFrom), a batch at a time, read by ix_app_jobs_due; a queued or running job never. Answers how many it
   * deleted. The apps' hourly prune runs it (AppsFeature).
   * @param {object} options a system context's
   */
  async function prune(options) {
    const before = jobsKeptFrom(new Date());
    let deleted = 0;
    for (;;) {
      const old = await appJobs.queryAll({ filters: { finishedBefore: before }, fields: ["id"], take: JOBS_PER_DELETE }, passedOn(options));
      if (old.length) deleted += Number(await appJobs.deleteWhere({ id: old.map((job) => String(job.id)) }, { ...passedOn(options), returning: "count" })) || 0;
      if (old.length < JOBS_PER_DELETE) return deleted;
    }
  }

  return Object.freeze({
    withTransaction,
    claimNext,
    claimStalled,
    nextDue,
    renew,
    release,
    saveSteps,
    finish,
    fail,
    askStops,
    stopAsked,
    anyRunningIn,
    isAiWork,
    prune
  });
}
