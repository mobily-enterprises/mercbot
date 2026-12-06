/**
 * A home deleted takes every row that names it (ON DELETE CASCADE from workspaces), and PostgreSQL finds each table's
 * rows of the home by workspace_id alone. These tables had no index leading with it, so each home deleted read every
 * home's rows of each of them (the data pass, 6 Dec 2026: a sequential scan of app_jobs and agent_goals for a quiet home
 * beside a busy one; chat_people skipped through (user_id, workspace_id), once per person of every home). Each gets
 * (workspace_id), which every read in a home's own scope (the resource's ownership) also takes. home_template_changes
 * names a home too but has no cascade from workspaces: it goes with its template, by (home_template_id, workspace_id),
 * which ix_home_template_changes_template leads with, as its reads do.
 * Built CONCURRENTLY, outside a transaction, one statement each, so the tables keep taking writes while they build.
 * Only adds (expand).
 */
const TABLES = Object.freeze([
  "agent_goals",
  "app_connected_confirms",
  "app_jobs",
  "app_script_runs",
  "app_send_counts",
  "app_versions",
  "app_watches",
  "bot_knowledge",
  "bot_knowledge_parts",
  "bot_requests",
  "chat_bots",
  "chat_people",
  "media_checks",
  "rooms_memories",
  "rooms_memory_queue"
]);

/** @param {import('knex').Knex} knex */
exports.up = async function up(knex) {
  for (const table of TABLES) await knex.raw(`CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_${table}_workspace ON ${table} (workspace_id)`);
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  for (const table of [...TABLES].reverse()) await knex.raw(`DROP INDEX CONCURRENTLY IF EXISTS ix_${table}_workspace`);
};

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
