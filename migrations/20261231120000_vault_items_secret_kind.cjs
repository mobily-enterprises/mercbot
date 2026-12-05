/**
 * vault_items.kind may also be a secret (D-263): a name with a sealed value and notes, such as an API key or a Wi-Fi
 * password (shared/vault.js). The check is replaced by a wider one, added NOT VALID, which checks every row written
 * from now on and takes its lock only for a moment; 20261231120100_vault_items_secret_kind_validated.cjs checks the
 * rows already there. The release before writes only the kinds it already allowed. Only adds (expand): no kind it
 * allowed is taken away.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(`alter table vault_items
    drop constraint if exists ck_vault_items_kind,
    add constraint ck_vault_items_kind check (kind in ('login', 'card', 'contact', 'secret')) not valid`);
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw(`alter table vault_items
    drop constraint if exists ck_vault_items_kind,
    add constraint ck_vault_items_kind check (kind in ('login', 'card', 'contact')) not valid`);
};
