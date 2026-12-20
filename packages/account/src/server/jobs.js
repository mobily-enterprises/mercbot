// Background jobs every server runs (D-15), such as archiving a month of daily totals: each job's period is claimed by
// one server at a time, and a claim left by a server that died is taken by another after an hour (or `claimFor`).

const CLAIM_FOR_MS = 60 * 60 * 1000;

/** An hourly job's period: its hour, "YYYYMMDDHH". */
export const hourOf = (at) => at.toISOString().slice(0, 13).replace(/\D/gu, "");

/**
 * Claims a job's period for this server, unless another server holds it (claimed within the hour) or it's done.
 * @param {{ jobs: any, job: string, period: string, server: string, at: Date, options: object, claimFor?: number }} claim
 *   `jobs` is the handle of the jobs table (job, period, state, server, claimedAt, details, with a claimedBefore filter);
 *   `claimFor`, how long a claim holds, in milliseconds (an hour)
 * @returns {Promise<boolean>}
 */
export async function claimJob({ jobs, job, period, server, at, options, claimFor = CLAIM_FOR_MS }) {
  await jobs.createMany(
    [{ job, period, state: "running", server: "", claimedAt: new Date(0).toISOString(), details: {} }],
    { ...options, onConflict: { keys: ["job", "period"], action: "ignore" }, returning: "none" }
  );
  const claimed = await jobs.patchWhere(
    { job, period, state: "running", claimedBefore: new Date(at.getTime() - claimFor).toISOString() },
    { server, claimedAt: at.toISOString() },
    { ...options, returning: "count" }
  );
  return claimed > 0;
}
