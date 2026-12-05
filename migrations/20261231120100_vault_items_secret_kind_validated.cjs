/**
 * The rows already in vault_items checked against the wider kind check of 20261231120000_vault_items_secret_kind.cjs.
 * Its own migration, so its transaction holds only VALIDATE's lock, which lets writes go on while the rows are read.
 * Only adds (expand).
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw("alter table vault_items validate constraint ck_vault_items_kind");
};

/** Nothing to undo: a validated check is the same check, and 20261231120000's down puts the narrower one back. */
exports.down = async function down() {};
