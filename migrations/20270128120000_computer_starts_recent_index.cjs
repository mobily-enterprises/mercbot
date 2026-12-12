/**
 * What a computer's start is expected to take (D-280, computerStarts.js `expected`) is read from the last 20 starts of
 * its kind that started, newest first: `order by ended_at desc nulls last, id desc`, the order the resource's sort
 * "-endedAt" sends. ix_computer_starts_measured (cold, ended_at) keeps its rows with NULLs first, in that order's
 * opposite, so no read could use it for the order: each start read every start of its kind that ever started, in every
 * home, and sorted them (the test pass, 12 Dec 2026: 2,025 rows read for 20). This one keeps the read's own order, so
 * it reads the 20 alone; the other goes, as nothing reads by it.
 * Built CONCURRENTLY, outside a transaction, so starts keep being recorded while it builds. Dropping an index takes no
 * row or column the release before reads.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(
    "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_computer_starts_recent ON computer_starts (cold, ended_at DESC NULLS LAST, id DESC) WHERE outcome = 'started'"
  );
  await knex.raw("DROP INDEX CONCURRENTLY IF EXISTS ix_computer_starts_measured");
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_computer_starts_measured ON computer_starts (cold, ended_at) WHERE outcome = 'started'");
  await knex.raw("DROP INDEX CONCURRENTLY IF EXISTS ix_computer_starts_recent");
};

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
