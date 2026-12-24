/**
 * 20270224150000_messages_for_user.cjs built ix_messages_for_user CONCURRENTLY IF NOT EXISTS with no check for a
 * leftover: a build stopped part way leaves an invalid index, and a run again finds it, builds nothing and is recorded
 * done, so the deletes of a person's own lines (messageRepository.js) read without it. That migration has run and is
 * never edited, so this one repairs what it built: an invalid ix_messages_for_user is dropped and built again; a valid
 * one is left as it is. Built CONCURRENTLY, outside a transaction, so messages keep being written while it builds.
 * Only adds (expand).
 * @param {import('knex').Knex} knex
 */
const NAME = "ix_messages_for_user";

exports.up = async function up(knex) {
  const { rows: [left] } = await knex.raw("select x.indisvalid as valid from pg_index x where x.indexrelid = to_regclass(?)", [NAME]);
  if (left && !left.valid) await knex.raw("DROP INDEX CONCURRENTLY IF EXISTS ??", [NAME]);
  await knex.raw(`CREATE INDEX CONCURRENTLY IF NOT EXISTS ${NAME} ON messages (for_user_id) WHERE for_user_id IS NOT NULL`);
};

// The index is 20270224150000_messages_for_user.cjs's, and its down drops it.
exports.down = async function down() {};

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
