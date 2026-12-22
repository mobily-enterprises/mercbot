/**
 * A line Mercbot posts for one person (where he took them, the card he opened, their preference changes, their own room
 * settings): whom it is for (`for_user_id`), so that person alone reads it in the chat and only they get its unread and
 * notification (messageRepository.js); the chat's bots still read it. Null for a line for everyone, as every line
 * before this was. Their account going takes their lines with it. The partial index holds the few personal lines alone,
 * for that delete; built CONCURRENTLY, outside a transaction, so messages keep being written while it builds.
 *
 * Only adds (expand): the release before reads none of it, and existing rows need no value.
 */
/** @param {import('knex').Knex} knex */
exports.up = async function up(knex) {
  await knex.raw("ALTER TABLE messages ADD COLUMN IF NOT EXISTS for_user_id bigint");
  // The key added NOT VALID, then validated: no long lock on messages while its rows (all null) are checked. Each step
  // is its own statement here (no transaction), so the key is dropped first: a run stopped part way can run again.
  await knex.raw(`ALTER TABLE messages
    DROP CONSTRAINT IF EXISTS messages_for_user_id_fkey,
    ADD CONSTRAINT messages_for_user_id_fkey FOREIGN KEY (for_user_id) REFERENCES users (id) ON DELETE CASCADE NOT VALID`);
  await knex.raw("ALTER TABLE messages VALIDATE CONSTRAINT messages_for_user_id_fkey");
  await knex.raw("CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_messages_for_user ON messages (for_user_id) WHERE for_user_id IS NOT NULL");
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("DROP INDEX CONCURRENTLY IF EXISTS ix_messages_for_user");
  await knex.raw("ALTER TABLE messages DROP COLUMN IF EXISTS for_user_id"); // its key goes with it
};

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
