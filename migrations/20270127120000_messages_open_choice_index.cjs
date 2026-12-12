/**
 * A person's newest open choice card in a chat (messageRepository.js latestOpenCardFor), which their every message
 * looks for, to close it (botChat.js, R4 amended 2026-12-12): since typing closes one's own newest open card wherever it
 * is, not only the chat's newest choice card, the read passes the chat's answered and closed cards on its way back, by
 * ix_messages_conversation_kind every choice card the chat has had. Partial, on the open choice cards alone: the read's
 * own conditions (`kind = 'choice'`, neither `chosen` nor `inactive` in its body) imply it, so the planner takes it, and
 * a chat's answered cards stay out of it. Built CONCURRENTLY, outside a transaction, so messages keep being written while
 * it builds. Only adds (expand).
 */
/** @param {import('knex').Knex} knex */
exports.up = async function up(knex) {
  await knex.raw(
    "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_messages_open_choice ON messages (conversation_id, id) " +
      "WHERE kind = 'choice' AND (body ->> 'chosen') IS NULL AND (body ->> 'inactive') IS NULL"
  );
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("DROP INDEX CONCURRENTLY IF EXISTS ix_messages_open_choice");
};

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
