/**
 * The Logic tab's newest coding-loop rounds of each script (appsRepository latestRounds), by an index with the home first
 * (the data pass): the home's read adds its workspace_id, which ix_app_script_rounds_script (app_id, script_key, id) leaves
 * out, so the planner could take the primary key backwards and filter out every newer round of the home's other apps
 * and scripts (35,276 rows read for 40 at 5,000 rounds). (workspace_id, app_id, script_key, id) serves the whole
 * condition, newest first. Built CONCURRENTLY, outside a transaction, so rounds keep being written while it builds.
 * Only adds (expand).
 */
/** @param {import('knex').Knex} knex */
exports.up = async function up(knex) {
  await knex.raw("CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_app_script_rounds_home ON app_script_rounds (workspace_id, app_id, script_key, id)");
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("DROP INDEX CONCURRENTLY IF EXISTS ix_app_script_rounds_home");
};

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
