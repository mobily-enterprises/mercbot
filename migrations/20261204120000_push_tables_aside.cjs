/**
 * Mercbot's notification devices and settings move onto JSKIT's push-core (D-262), whose own push_devices and
 * push_settings take their names. push-core's migrations run after Mercbot's own (package.json `jskit.migrations`):
 * 20261129120000_push_notifications.cjs made Mercbot's tables, and this one puts them aside under names of their own,
 * with their primary keys and id sequences, whose names push-core's tables would otherwise take. Then push-core makes
 * its tables, and after-push-core/20261204120100_push_core_rows.cjs carries the rows across and drops these.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  for (const table of ["push_devices", "push_settings"]) {
    await knex.raw(`alter table ${table} rename to ${table}_before_core`);
    await knex.raw(`alter index ${table}_pkey rename to ${table}_before_core_pkey`);
    await knex.raw(`alter sequence ${table}_id_seq rename to ${table}_before_core_id_seq`);
  }
};

// The release before reads push_devices and push_settings in Mercbot's own shape while a copy updates one server at a
// time: for those minutes its notification settings and sends fail, and nothing is lost (the rows are carried across).
exports.contracts = "Renames Mercbot's push_devices and push_settings aside so push-core creates its own tables (D-262); after-push-core/20261204120100_push_core_rows.cjs carries every row across.";

exports.down = async function down(knex) {
  for (const table of ["push_devices", "push_settings"]) {
    await knex.raw(`alter sequence if exists ${table}_before_core_id_seq rename to ${table}_id_seq`);
    await knex.raw(`alter index if exists ${table}_before_core_pkey rename to ${table}_pkey`);
    await knex.raw(`alter table if exists ${table}_before_core rename to ${table}`);
  }
};
