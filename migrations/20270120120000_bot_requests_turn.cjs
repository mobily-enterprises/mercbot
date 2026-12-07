/**
 * The turn a request between bots was asked in (D-73, amended 7 Dec 2026): a bot asks another in a turn a person's
 * message started, and every AI call of the request, the asked bot's and the asking bot's on hearing back, is that turn's,
 * on whichever server runs its steps, which a request's row must carry since the steps run long after the turn.
 * - bot_requests gains turn_id: the id of the person's message whose turn asked it (as usage_events.turn_id keeps it),
 *   or null when no message's turn did. Every row before it has none.
 *
 * ADD COLUMN, nullable without a default, is a change to the catalog alone, no rewrite and no scan; it takes the
 * table's ACCESS EXCLUSIVE lock for a moment only, with a short lock_timeout so a long query on the table fails this
 * migration rather than queueing every request's step behind it. No index and no foreign key: nothing reads requests by
 * it, and a message's removal leaves the number as it was, as usage_events keeps it. Only adds (expand): the release
 * before writes none, which leaves it null.
 * @param {import('knex').Knex} knex
 */

const LOCK_TIMEOUT = "5s";

exports.up = async function up(knex) {
  await knex.transaction(async (trx) => {
    await trx.raw(`set local lock_timeout = '${LOCK_TIMEOUT}'`);
    await trx.raw("alter table bot_requests add column if not exists turn_id bigint");
  });
};

exports.down = async function down(knex) {
  await knex.raw("alter table bot_requests drop column if exists turn_id");
};

// The transaction is the migration's own, so its lock_timeout ends with it.
exports.config = { transaction: false };
