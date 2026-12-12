import os from "node:os";
import { claimJob } from "./jobs.js";

// What a warm-up of a provider's prompt cache (D-274, the bots' warmUp.js) reads and claims in the usage tables: whether
// a call that sent the shared start, real or a warm-up, warmed the provider lately, and its turn, once across servers (D-15).

/** What a warm-up's calls are recorded as being for (usage_events.purpose), apart from real work. */
export const WARM_UP_PURPOSE = "warm_up";
const WARM_UP_JOB = "warm-up";

/**
 * @param {object} dependencies
 * @param {Record<string, any>} dependencies.resources the account feature's handles: usageEvents and usageJobs
 * @param {(reason: string) => object} dependencies.systemContext the feature's system scope
 * @param {string} [dependencies.server] who this server is, in a claim
 */
export function createWarmUpLedger({ resources, systemContext, server = `${os.hostname()}:${process.pid}`.slice(0, 120) }) {
  const { usageEvents, usageJobs } = resources;
  const system = (reason) => ({ context: systemContext(reason) });

  /**
   * When the latest call on a kind of AI that sent the shared start and finished was, since a moment, or null: any home's
   * bot's reply or a warm-up (usage_events.shared_start: the Builder's own `build` turns, browser steps, pictures, a
   * reply's checks and summaries never send it, so they never keep it cached; a failed call warmed nothing). A bounded
   * recent range of usage_events (partitioned by day, with a block range index on created_at), never its history.
   * @param {{ kind: string, since: Date }} asked
   * @returns {Promise<Date | null>}
   */
  async function lastCallAt({ kind, since }) {
    const [row] = await usageEvents.aggregate(
      { measures: { last: { max: "createdAt" } }, filters: { kind, sharedStart: true, state: "done", createdSince: since.toISOString() } },
      system("find whether a call warmed an AI provider's prompt cache lately")
    );
    return row?.last ? new Date(row.last) : null;
  }

  /**
   * Claims a provider's warm-up for this server, once across servers: false when another server claimed it within
   * `claimFor` milliseconds.
   * @param {{ provider: string, at: Date, claimFor: number }} asked
   */
  function claim({ provider, at, claimFor }) {
    return claimJob({
      jobs: usageJobs,
      job: WARM_UP_JOB,
      period: String(provider).slice(0, 10),
      server,
      at,
      claimFor,
      options: system("claim an AI provider's warm-up")
    });
  }

  return Object.freeze({
    lastCallAt,
    claim
  });
}
