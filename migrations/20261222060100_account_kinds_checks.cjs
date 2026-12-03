/**
 * What the account and integrations tables may hold, said by the database as the code already keeps it:
 * - vault_items.kind: a login, a card or contact info (D-17), the only kinds the Vault saves (shared/vault.js
 *   vaultProblem); anything else is refused there with "Choose a login, a card or contact info."
 * - plugin_accounts.status: needs-auth or connected (D-31), and sign_in_state, a sign-in started or failed, or none.
 * Added NOT VALID, which checks every row written from now on and takes its lock only for a moment; the rows already
 * there are checked by 20261222060200_account_kinds_validated.cjs, in a transaction of its own, under a lock that lets
 * writes go on. The release before writes only these values. Only adds (expand).
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw("alter table vault_items add constraint ck_vault_items_kind check (kind in ('login', 'card', 'contact')) not valid");
  await knex.raw(`alter table plugin_accounts
    add constraint ck_plugin_accounts_status check (status in ('needs-auth', 'connected')) not valid,
    add constraint ck_plugin_accounts_sign_in_state check (sign_in_state is null or sign_in_state in ('started', 'failed')) not valid`);
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("alter table plugin_accounts drop constraint if exists ck_plugin_accounts_sign_in_state, drop constraint if exists ck_plugin_accounts_status");
  await knex.raw("alter table vault_items drop constraint if exists ck_vault_items_kind");
};
