/**
 * Two reads every message sent and every turn makes of a chat, which read its whole history once it was long (data
 * pass, 2 Dec 2026: 9,003 rows read for a chat of 3,000 messages, 63 for one of 20):
 * - a chat's latest message of a kind (a choice card as a person writes, a bot's cards and to-do list in its turn,
 *   messageRepository.js latestOfKind, turnRepository.js latestMessage): through (conversation_id, id) PostgreSQL walked
 *   back over every other kind of message to the newest of that one, the whole chat when it had none. By chat, kind and
 *   id it reads that kind's newest at once.
 * - a person's message already stored with a client id, after a retry (D-19, messageRepository.js byClientId), looked
 *   for on every send: by chat and client id among people's messages, its condition the read's own (role = 'user', and
 *   a client id compared, so one is there).
 * Built CONCURRENTLY, outside a transaction, so messages keep being written while they build. Only adds (expand).
 */
const INDEXES = Object.freeze([
  ["ix_messages_conversation_kind", "messages (conversation_id, kind, id)"],
  ["ix_messages_client_id", "messages (conversation_id, (body ->> 'clientId')) WHERE role = 'user' AND (body ->> 'clientId') IS NOT NULL"]
]);

/** @param {import('knex').Knex} knex */
exports.up = async function up(knex) {
  for (const [name, on] of INDEXES) await knex.raw(`CREATE INDEX CONCURRENTLY IF NOT EXISTS ${name} ON ${on}`);
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  for (const [name] of INDEXES) await knex.raw(`DROP INDEX CONCURRENTLY IF EXISTS ${name}`);
};

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
