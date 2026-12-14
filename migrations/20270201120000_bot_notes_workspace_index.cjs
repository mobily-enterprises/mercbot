/**
 * A home deleted takes its bots' notes (bot_notes.workspace_id, ON DELETE CASCADE), and PostgreSQL finds them by that
 * key: without an index leading with workspace_id each home's delete read every home's notes
 * (everyForeignKeyIndexed.integration.test.js). The table's other keys lead an index already (ix_bot_notes_bot,
 * ix_bot_notes_conversation).
 * Built CONCURRENTLY, outside a transaction, so bots keep writing notes while it builds. Only adds (expand).
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw("CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_bot_notes_workspace ON bot_notes (workspace_id)");
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("DROP INDEX CONCURRENTLY IF EXISTS ix_bot_notes_workspace");
};

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
