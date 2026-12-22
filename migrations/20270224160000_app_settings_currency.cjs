/**
 * The home's currency for its apps' money: an ISO 4217 code ("EUR") its money fields, totals and formulas show in,
 * taken from its owner's preferred currency as the home is made. Only adds (expand): a column the release before never
 * reads; null shows money bare, as before.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw("alter table app_settings add column currency char(3) constraint app_settings_currency_check check (currency ~ '^[A-Z]{3}$')");
};

exports.down = async function down(knex) {
  await knex.raw("alter table app_settings drop column if exists currency");
};
