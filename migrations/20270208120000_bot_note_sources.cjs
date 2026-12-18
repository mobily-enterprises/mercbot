/**
 * A bot's note keeps the other chats its facts came from (D-305, amended 2026-12-18): `bot_notes.source_chat_ids`, the
 * chats whose lines or notes the bot was shown in the turn it noted it (botNotes.js remember), its own chat left out.
 * A note is then read only where every one of them is readable (records/rowPolicies.js ofReadableNote), so taking
 * someone out of a room hides at once the notes made from it. Notes from before have none, and keep today's reading.
 *
 * No foreign key, on purpose: a deleted source chat's id is never readable again, so the notes made from it stay
 * hidden for good rather than widening. Only adds (expand): a column with a constant default, which PostgreSQL adds
 * without rewriting the table.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw("ALTER TABLE bot_notes ADD COLUMN source_chat_ids bigint[] NOT NULL DEFAULT '{}'");
  await knex.raw(
    "COMMENT ON COLUMN bot_notes.source_chat_ids IS 'The other chats the note''s facts came from; empty for notes from before, which keep today''s reading.'"
  );
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("ALTER TABLE bot_notes DROP COLUMN source_chat_ids");
};
