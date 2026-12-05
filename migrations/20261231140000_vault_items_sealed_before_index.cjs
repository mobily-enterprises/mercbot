/**
 * The Vault values sealed before home keys (`v: 1`, D-264), which each web server's upkeep looks for every hour
 * (vaultKeys.js reseal, accountService.js VAULT_SEARCH sealedBefore), by a partial index holding only them (the data
 * pass): without it the search read every item's data, 100,100 rows for none at 100,100 items. Once every value is
 * sealed again the index is empty, and the search reads nothing. Built CONCURRENTLY, outside a transaction, so items
 * keep being written while it builds. Only adds (expand).
 */
/** @param {import('knex').Knex} knex */
exports.up = async function up(knex) {
  await knex.raw("CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_vault_items_sealed_before ON vault_items (id) WHERE ((data -> 'secret') ->> 'v') = '1'");
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("DROP INDEX CONCURRENTLY IF EXISTS ix_vault_items_sealed_before");
};

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
