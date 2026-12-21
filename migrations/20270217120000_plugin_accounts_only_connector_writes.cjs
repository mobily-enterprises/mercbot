/**
 * "Only I can send or change things with this account" (D-319, the owner, 2026-12-21): the switch the person who
 * connected an account sets on it. Only adds (expand).
 * - plugin_accounts.only_connector_writes: on, only the person who connected the account (its user_id) sends or changes
 *   things through it, and everyone else in the home, and their bots, only read it; off, the default, everyone uses it
 *   under the usual rules. Every account there is now stays off.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw("alter table plugin_accounts add column only_connector_writes boolean not null default false");
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("alter table plugin_accounts drop column if exists only_connector_writes");
};
