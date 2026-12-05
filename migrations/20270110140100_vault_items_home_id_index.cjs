/**
 * A home's Vault items newest first, of every kind or of one (the data pass, 6 Dec 2026): a page of the Vault
 * (accountService.js vault, 50 items after the page before's last) reads its home's items, or its home's items of the tab's
 * kind, in id order and stops at the page's end. On the home's indexes alone it read every item of the home, or walked
 * every home's newer items backwards: 3,460 rows for a next page of 50 in a home of 180 items beside another home's
 * 3,000. Built CONCURRENTLY, outside a transaction, so items keep being written while they build. Only adds (expand).
 * - ix_vault_items_home_id: every kind's page (workspace_id, then id).
 * - ix_vault_items_home_kind_id: one tab's (workspace_id, kind, then id).
 */
/** @param {import('knex').Knex} knex */
exports.up = async function up(knex) {
  await knex.raw("CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_vault_items_home_id ON vault_items (workspace_id, id)");
  await knex.raw("CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_vault_items_home_kind_id ON vault_items (workspace_id, kind, id)");
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("DROP INDEX CONCURRENTLY IF EXISTS ix_vault_items_home_kind_id");
  await knex.raw("DROP INDEX CONCURRENTLY IF EXISTS ix_vault_items_home_id");
};

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
