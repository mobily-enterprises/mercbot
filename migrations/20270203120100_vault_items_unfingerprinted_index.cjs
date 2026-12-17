/**
 * The home's logins and secrets not fingerprinted yet (D-263, second amendment of 2026-12-16): every blanking of a
 * home's posts asks for them (accountService.js vaultBlanker, VAULT_SEARCH `unfingerprinted`), so the read must cost
 * nothing once they are all done: this partial index holds those items alone, and is empty once each has been
 * fingerprinted. Built CONCURRENTLY, outside a transaction, so items keep being written while it builds; a build an
 * earlier run left unfinished (an invalid index) is dropped and made again. Only adds (expand).
 * @param {import('knex').Knex} knex
 */
const NAME = "ix_vault_items_unfingerprinted";

exports.up = async function up(knex) {
  const { rows: [left] } = await knex.raw("select x.indisvalid as valid from pg_index x where x.indexrelid = to_regclass(?)", [NAME]);
  if (left && !left.valid) await knex.raw("DROP INDEX CONCURRENTLY IF EXISTS ??", [NAME]);
  await knex.raw(`CREATE INDEX CONCURRENTLY IF NOT EXISTS ${NAME} ON vault_items (workspace_id)
    WHERE kind IN ('login', 'secret') AND fingerprinted_iv IS DISTINCT FROM (data -> 'secret' ->> 'iv')`);
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw(`DROP INDEX CONCURRENTLY IF EXISTS ${NAME}`);
};

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
