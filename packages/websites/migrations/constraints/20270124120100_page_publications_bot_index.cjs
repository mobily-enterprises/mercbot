/**
 * A bot deleted finds the pages it published (page_publications.bot_id, ON DELETE CASCADE) by an index of their own (the
 * deep review, 11 Dec 2026): `ux_page_publications_page` leads with the home, so each bot deleted read every home's
 * publications. Built CONCURRENTLY, outside a transaction, so pages keep being published while it builds. Only adds
 * (expand). tests/server/everyForeignKeyIndexed.integration.test.js keeps every foreign key so.
 */
/** @param {import('knex').Knex} knex */
exports.up = async function up(knex) {
  await knex.raw("CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_page_publications_bot ON page_publications (bot_id)");
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("DROP INDEX CONCURRENTLY IF EXISTS ix_page_publications_bot");
};

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
