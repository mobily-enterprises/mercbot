// Statements of the test database stuck on a lock: how many there are, and a wait until enough are. A test holds a lock
// in a transaction of its own and waits here until the operation it races reaches it. No node:test here, so any test
// can import it.
import assert from "node:assert/strict";

/**
 * How many of this database's statements wait on a lock now; with `statement`, only those starting with it, and with
 * `event`, only those waiting on that kind of lock (pg_stat_activity's wait_event: "advisory", "tuple", ...).
 * @param {import("knex").Knex} knex
 * @param {{ statement?: string, event?: string }} [which]
 */
export async function lockWaiters(knex, { statement, event } = {}) {
  const query = knex("pg_stat_activity").whereRaw("datname = current_database()").where({ wait_event_type: "Lock" });
  if (statement !== undefined) query.whereILike("query", `${statement}%`);
  if (event !== undefined) query.where({ wait_event: event });
  const { n } = await query.first(knex.raw("count(*)::int AS n"));
  return n;
}

/**
 * Waits until at least `count` (1) of this database's statements wait on a lock, of those lockWaiters counts with
 * `statement` and `event`; fails after `withinMs` (10 seconds), naming `what`. The bound runs on the machine's own
 * clock (performance.now), so a test that holds Date still keeps it.
 * @param {import("knex").Knex} knex
 * @param {{ statement?: string, event?: string, count?: number, withinMs?: number, what?: string }} [how]
 */
export async function waitingOn(knex, { statement, event, count = 1, withinMs = 10_000, what } = {}) {
  for (const until = performance.now() + withinMs; performance.now() < until;) {
    if (await lockWaiters(knex, { statement, event }) >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail(what ?? (statement === undefined ? `fewer than ${count} statements waited on a lock` : `nothing waited on a lock running ${statement}`));
}
