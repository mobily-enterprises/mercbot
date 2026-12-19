/**
 * Each person's Making apps chat (the owner, 19 Dec 2026): in a home whose Builder is its main bot, that bot makes apps in
 * a private chat of its own with each person, titled "Making apps", and is the main bot everywhere else.
 * `conversations.making_apps_bot_id` marks such a chat with its bot; its person is its maker (made_by), and each person
 * has at most one with a bot (ux_conversations_making_apps, which leads with the bot, so a bot's removal finds its chats
 * by it). A turn there is the bot's building turn (botTurns.js buildsApps); records/chatRepository.js makingApps finds
 * it or makes it.
 *
 * Only adds (expand): a column with no default, which PostgreSQL adds without rewriting the table, its key to the bot
 * (checked at once, as every row has none) and an index over the rows that have one, none yet.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(`
    ALTER TABLE conversations
      ADD COLUMN making_apps_bot_id bigint,
      ADD CONSTRAINT conversations_making_apps_bot_foreign FOREIGN KEY (making_apps_bot_id, workspace_id) REFERENCES bots (id, workspace_id) ON DELETE CASCADE,
      ADD CONSTRAINT conversations_making_apps_private_check CHECK ((making_apps_bot_id IS NULL OR kind = 'private'))
  `);
  await knex.raw(
    "CREATE UNIQUE INDEX ux_conversations_making_apps ON conversations (making_apps_bot_id, made_by) WHERE making_apps_bot_id IS NOT NULL"
  );
  await knex.raw(
    "COMMENT ON COLUMN conversations.making_apps_bot_id IS 'A person''s Making apps chat: the bot, the home''s main bot and Builder, that makes their apps here; the person is made_by.'"
  );
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("DROP INDEX ux_conversations_making_apps");
  await knex.raw("ALTER TABLE conversations DROP COLUMN making_apps_bot_id");
};
