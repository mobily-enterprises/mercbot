/**
 * A home's starter apps and Calendar are claimed before they're added (D-130, D-277, D-19): `starter_apps_claimed_at` and
 * `sample_calendar_claimed_at` say when a server took the home's turn to add them, and `starter_apps_at` and
 * `sample_calendar_at` now say when they were added. A server that stopped part way leaves only its claim, which another
 * open takes once it is ten minutes old (starterApps.js). Only adds (expand): nullable columns the release before never
 * reads.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.schema.alterTable("app_settings", (table) => {
    table.timestamp("starter_apps_claimed_at", { useTz: true }).nullable();
    table.timestamp("sample_calendar_claimed_at", { useTz: true }).nullable();
  });
};

exports.down = async function down(knex) {
  await knex.schema.alterTable("app_settings", (table) => {
    table.dropColumn("starter_apps_claimed_at");
    table.dropColumn("sample_calendar_claimed_at");
  });
};
