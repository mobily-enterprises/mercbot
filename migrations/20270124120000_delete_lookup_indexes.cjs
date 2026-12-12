/**
 * The foreign keys a delete still looked up with no index (the deep review, 11 Dec 2026): a row deleted makes PostgreSQL
 * find every row naming it (ON DELETE CASCADE or SET NULL), and without an index that leads with the key each look-up
 * read the whole table, every home's rows, as 20261216120000_foreign_key_indexes.cjs says.
 * - A chat deleted: the common knowledge it was said in, and the notifications waiting for it.
 * - A bot deleted (its maker's or an owner's Delete, or its home going): its page versions, apps, the home's Builder,
 *   its common knowledge notes, its thoughts and its runs.
 * - A bot's seat in a chat deleted (a bot taken out of a chat, a chat deleted): its sign-in follow-ups, whose only index
 *   held the ready ones.
 * - A home deleted: its common knowledge and follow-ups, whose home indexes held only the live notes and the waiting
 *   follow-ups, and for each of its apps the app's pins, practice copies and confirmations.
 * Partial on the column not being null where most rows have none: the look-up's equal value implies it.
 * Built CONCURRENTLY, outside a transaction, one statement each, so the tables keep taking writes while they build.
 * Only adds (expand). tests/server/everyForeignKeyIndexed.integration.test.js keeps every foreign key so.
 */
const INDEXES = Object.freeze([
  ["ix_common_knowledge_chat", "common_knowledge (from_conversation_id) WHERE from_conversation_id IS NOT NULL"],
  ["ix_push_queue_chat", "push_queue (chat_id)"],
  ["ix_page_versions_bot", "page_versions (bot_id)"],
  ["ix_apps_bot", "apps (bot_id) WHERE bot_id IS NOT NULL"],
  ["ix_apps_made_by_bot", "apps (made_by_bot_id) WHERE made_by_bot_id IS NOT NULL"],
  ["ix_app_settings_builder", "app_settings (builder_bot_id) WHERE builder_bot_id IS NOT NULL"],
  ["ix_common_knowledge_bot", "common_knowledge (via_bot_id) WHERE via_bot_id IS NOT NULL"],
  ["ix_bot_thoughts_bot", "bot_thoughts (bot_id)"],
  ["ix_agent_runs_bot", "agent_runs (bot_id)"],
  ["ix_connect_follow_ups_chat_bot", "connect_follow_ups (chat_bot_id)"],
  ["ix_common_knowledge_workspace", "common_knowledge (workspace_id)"],
  ["ix_connect_follow_ups_workspace", "connect_follow_ups (workspace_id)"],
  ["ix_home_app_pins_app", "home_app_pins (app_id)"],
  ["ix_app_practices_app", "app_practices (app_id)"],
  ["ix_app_connected_confirms_app", "app_connected_confirms (app_id)"]
]);

/** @param {import('knex').Knex} knex */
exports.up = async function up(knex) {
  // One statement each: CREATE INDEX CONCURRENTLY can't share a statement, nor run in a transaction.
  for (const [name, on] of INDEXES) await knex.raw(`CREATE INDEX CONCURRENTLY IF NOT EXISTS ${name} ON ${on}`);
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  for (const [name] of [...INDEXES].reverse()) await knex.raw(`DROP INDEX CONCURRENTLY IF EXISTS ${name}`);
};

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
