/**
 * The rows already in vault_items and plugin_accounts checked against what 20261222060100_account_kinds_checks.cjs says
 * they may hold. Its own migration, so its transaction holds only VALIDATE's lock, which lets writes go on while the rows
 * are read. A row that breaks a check stops it, naming the check; nothing is changed or deleted. Only adds (expand).
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw("alter table vault_items validate constraint ck_vault_items_kind");
  await knex.raw("alter table plugin_accounts validate constraint ck_plugin_accounts_status");
  await knex.raw("alter table plugin_accounts validate constraint ck_plugin_accounts_sign_in_state");
};

/** Nothing to undo: a validated check is the same check, and 20261222060100's down drops it. */
exports.down = async function down() {};
