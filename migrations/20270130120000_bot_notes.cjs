/**
 * A bot's notes (D-305): what a bot learns while it works and keeps for itself (a preference, a setup answer, a
 * correction), written with its remember tool and read in its turns' Current state note, never in a file. Each note is
 * the chat it was learned in's (`conversation_id`), which decides where it's read: a public room's in every chat of the
 * bot, a private chat's in that chat and in other private chats whose people were all in it (rowPolicies.js
 * ofReadableNote). Deleting a chat forgets what was learned there.
 *
 * Only adds (expand): a new table nothing reads before this release.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(String.raw`
CREATE TABLE bot_notes (
  id bigserial PRIMARY KEY,
  workspace_id bigint NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  bot_id bigint NOT NULL,
  conversation_id bigint NOT NULL,
  text character varying(500) NOT NULL,
  created_by bigint REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  CONSTRAINT bot_notes_bot_foreign FOREIGN KEY (bot_id, workspace_id) REFERENCES bots (id, workspace_id) ON DELETE CASCADE,
  CONSTRAINT bot_notes_conversation_foreign FOREIGN KEY (conversation_id, workspace_id) REFERENCES conversations (id, workspace_id) ON DELETE CASCADE,
  CONSTRAINT bot_notes_text_words CHECK (length(text) >= 3 AND text ~ '\S')
);
CREATE INDEX ix_bot_notes_bot ON bot_notes (bot_id, conversation_id, id);
CREATE INDEX ix_bot_notes_conversation ON bot_notes (conversation_id);
`);
};

exports.down = async function down(knex) {
  await knex.raw("DROP TABLE IF EXISTS bot_notes");
};
