/**
 * A table's own options (D-334), by field ids: its `repeat` (packages/apps/src/shared/repeats.js), which makes each of
 * its records, once done, the start of the next one, and its `checks` across its fields
 * (packages/apps/src/shared/tableChecks.js). Only adds (expand): a column the release before never reads; null is a
 * table with none, as every table was.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw("alter table app_tables add column options jsonb");
};

exports.down = async function down(knex) {
  await knex.raw("alter table app_tables drop column if exists options");
};
