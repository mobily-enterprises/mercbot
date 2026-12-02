/**
 * A home's scripts by its home alone: the Scripts tab lists every script of a home (scripts.js overview, D-202), and
 * deleting a home finds its scripts through app_scripts' workspace_id foreign key. `ix_app_scripts_kind` (kind,
 * workspace_id) can't narrow by the home without a kind, so both read the whole index, every home's scripts. Built
 * CONCURRENTLY, outside a transaction, so the table keeps taking saves while it builds. Only adds (expand).
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw("CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_app_scripts_home ON app_scripts (workspace_id)");
};

exports.down = async function down(knex) {
  await knex.raw("DROP INDEX CONCURRENTLY IF EXISTS ix_app_scripts_home");
};

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
