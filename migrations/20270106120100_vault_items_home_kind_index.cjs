/**
 * A home's Vault items by kind (the review, 5 Dec 2026): every bot reply is kept clear of the home's logins' passwords and
 * secrets' values (accountService.js openSecrets, D-263), which reads the home's logins and secrets alone; on the home's
 * index alone it read every item of the home, 2,002 rows for 2 at 2,000 cards and contacts. Built CONCURRENTLY, outside
 * a transaction, so items keep being written while it builds. Only adds (expand).
 */
/** @param {import('knex').Knex} knex */
exports.up = async function up(knex) {
  await knex.raw("CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_vault_items_home_kind ON vault_items (workspace_id, kind)");
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("DROP INDEX CONCURRENTLY IF EXISTS ix_vault_items_home_kind");
};

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
