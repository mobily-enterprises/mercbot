/**
 * What a chat's bots' replies were shown of other chats (D-305, amended 2026-12-18): `conversations.shown_chats`, each
 * other chat a bot's reply here was shown (its turn's recall, read_chat, "since then" and notes), with the id of the
 * newest such reply, written by the same UPDATE that marks the chat's activity as the reply goes in
 * (records/messageRepository.js append). A later turn reads it with its chat, and keeps as a note's sources the chats
 * whose reply its chat's summary has folded in (an id at or below the summary's end), as it does those of the replies
 * it replays (botReplies.js), so "remember that" a turn after a recall still keeps the recalled chat.
 *
 * Only adds (expand): a column with a constant default, which PostgreSQL adds without rewriting the table. Chats from
 * before have none, as their earlier replies kept none.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw("ALTER TABLE conversations ADD COLUMN shown_chats jsonb NOT NULL DEFAULT '{}'::jsonb");
  await knex.raw(
    "COMMENT ON COLUMN conversations.shown_chats IS 'Each other chat a bot''s reply here was shown, with the newest such reply''s message id: the sources a later turn''s notes keep for replies folded into the chat''s summary.'"
  );
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("ALTER TABLE conversations DROP COLUMN shown_chats");
};
