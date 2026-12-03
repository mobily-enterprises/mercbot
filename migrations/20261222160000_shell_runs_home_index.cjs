/**
 * The bots' command runs by home (data pass, 2 Dec 2026): shell_runs.workspace_id references workspaces ON DELETE CASCADE
 * with no index leading with it, so deleting any home read every home's runs to find its own. The hourly sweep now
 * deletes runs that ended over a week ago (shellRuns.js removeOld), but a week of every home's runs is still many.
 * Built CONCURRENTLY, outside a transaction, so runs keep being written while it builds. Only adds (expand).
 */
const INDEXES = Object.freeze([
  ["ix_shell_runs_home", "shell_runs (workspace_id)"]
]);

/** @param {import('knex').Knex} knex */
exports.up = async function up(knex) {
  for (const [name, on] of INDEXES) await knex.raw(`CREATE INDEX CONCURRENTLY IF NOT EXISTS ${name} ON ${on}`);
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  for (const [name] of INDEXES) await knex.raw(`DROP INDEX CONCURRENTLY IF EXISTS ${name}`);
};

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
