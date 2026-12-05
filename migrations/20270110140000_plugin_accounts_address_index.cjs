/**
 * The accounts at an address (the data pass, 6 Dec 2026): removing accounts of an app each person reaches at their own
 * address (D-265: a Vibe64 workspace) asks once which of their addresses an account in any home is still at, so its
 * registration stays (accounts.js addressesInUse, connector.js forgetUnused). On the app's index alone it read every
 * account of the app in every home, 1,001 rows at 500 other homes' accounts for the one it needed. Only accounts with an
 * address are in it (every other app's are null), and no stream lease write touches it, so a lease renewal stays a
 * change of its row alone. Built CONCURRENTLY, outside a transaction, so accounts keep being written while it builds.
 * Only adds (expand).
 */
/** @param {import('knex').Knex} knex */
exports.up = async function up(knex) {
  await knex.raw("CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_plugin_accounts_address ON plugin_accounts (address) WHERE address IS NOT NULL");
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("DROP INDEX CONCURRENTLY IF EXISTS ix_plugin_accounts_address");
};

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
