/**
 * common_knowledge's index for a home deleted (20270124120000_delete_lookup_indexes.cjs, `ix_common_knowledge_workspace`,
 * workspace_id alone) won the home's live-entries reads on a table not yet analyzed: the bot card's count read the
 * home's every entry, twice, through it (602 rows for a cap of 51, commonKnowledge.integration.test.js), where
 * `ix_common_knowledge_live` (workspace_id, id DESC) WHERE removed_at IS NULL reads the newest 51 alone. Its place is
 * taken by (workspace_id, removed_at, id): a home deleted still finds every row of the home by it, and a live read
 * finds the home's live entries in id order by it too, so whichever index the planner takes reads the newest alone.
 * Built CONCURRENTLY before the one it replaces goes, so a home deleted is never without one. Dropping an index takes
 * nothing a release reads: only adds (expand) otherwise.
 */
/** @param {import('knex').Knex} knex */
exports.up = async function up(knex) {
  await knex.raw("CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_common_knowledge_home_live ON common_knowledge (workspace_id, removed_at, id)");
  await knex.raw("DROP INDEX CONCURRENTLY IF EXISTS ix_common_knowledge_workspace");
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_common_knowledge_workspace ON common_knowledge (workspace_id)");
  await knex.raw("DROP INDEX CONCURRENTLY IF EXISTS ix_common_knowledge_home_live");
};

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
