/**
 * The cards of one kind that name one slug, that a bot wrote in any chat of its home (messageRepository.js rewriteCards:
 * a template's change that every chat with its bot must show), chosen by the bot, the kind and `body ->> 'slug'` (the
 * data pass, 6 Dec 2026): through the bot's messages, or the chats' messages of that kind, it read every card and
 * message of the bot to find a few: 2,121 rows for 3 cards beside 900 other template cards, 9 beside none. By bot, kind
 * and slug it reads the matching cards alone. Partial, on the messages that name a slug: the read's own
 * `body ->> 'slug' = ?` implies it, so the planner takes it, and the rest of the messages stay out of it.
 * Built CONCURRENTLY, outside a transaction, so messages keep being written while it builds. Only adds (expand).
 */
/** @param {import('knex').Knex} knex */
exports.up = async function up(knex) {
  await knex.raw(
    "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_messages_bot_card_slug ON messages (author_bot_id, kind, (body ->> 'slug')) WHERE (body ->> 'slug') IS NOT NULL"
  );
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("DROP INDEX CONCURRENTLY IF EXISTS ix_messages_bot_card_slug");
};

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
