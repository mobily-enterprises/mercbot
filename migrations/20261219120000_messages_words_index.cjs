/**
 * A bot's rooms memory reads each chat's words (D-113, roomsMemoryRepository.js `wordsOnly`): a person's or a bot's
 * text lines, not Mercbot's or a status line. Its newest lines and its counts, capped, read a chat's words newest first
 * and stop at the cap, through an index of those lines alone; without it PostgreSQL read every line of the chat and
 * sorted them (review, 2 Dec 2026: 4,500 rows read for a chat of 4,500 lines where 1,001 were wanted). The index's
 * condition is `wordsOnly`'s, word for word, so a query with it can use it.
 * Built CONCURRENTLY, outside a transaction, so messages keep being written while it builds. Only adds (expand).
 */
const NAME = "ix_messages_words";
const ON = "messages (conversation_id, id) WHERE kind = 'text' AND role <> 'system' AND coalesce(body ->> 'text', '') <> '' AND body ->> 'lead' IS NULL";

/** @param {import('knex').Knex} knex */
exports.up = async function up(knex) {
  await knex.raw(`CREATE INDEX CONCURRENTLY IF NOT EXISTS ${NAME} ON ${ON}`);
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw(`DROP INDEX CONCURRENTLY IF EXISTS ${NAME}`);
};

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
