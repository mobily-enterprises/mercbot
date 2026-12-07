/**
 * The start each AI call asked to be routed with (D-274, noted 7 Dec 2026): its `prompt_cache_key`, so a rehearsal
 * tells a call that sent a different start (another key, or none) from one that sent the same start and landed where
 * nothing of it was cached (the same key, little cached).
 * - usage_events gains start_key: `mercbot-start-…` for a call sending the start every home's bots share,
 *   `mercbot-<path>-…` for a path's own fixed start (sendingFixedStart), or null for a call that asked for none. Every
 *   row before it has none.
 *
 * usage_events is large and partitioned by day, and the release before keeps writing it while this runs. ADD COLUMN,
 * nullable without a default, is a change to the catalog alone, no rewrite and no scan, its partitions following their
 * table; it takes the table's ACCESS EXCLUSIVE lock (the parent's and each partition's) for a moment only, with a short
 * lock_timeout so a long query on the table fails this migration rather than queueing every call's insert behind it.
 * No index: nothing reads by key yet (a rehearsal reads a home's rows of a few minutes). Only adds (expand): the release
 * before writes none, which leaves it null.
 * @param {import('knex').Knex} knex
 */

const LOCK_TIMEOUT = "5s";

exports.up = async function up(knex) {
  await knex.transaction(async (trx) => {
    await trx.raw(`set local lock_timeout = '${LOCK_TIMEOUT}'`);
    await trx.raw("alter table usage_events add column if not exists start_key character varying(80)");
  });
};

exports.down = async function down(knex) {
  await knex.raw("alter table usage_events drop column if exists start_key");
};

// The transaction is the migration's own, so its lock_timeout ends with it.
exports.config = { transaction: false };
