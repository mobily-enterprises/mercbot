/**
 * What each chat was given of the Vault (`vault_given_items`, 20270202120000_vault_given_items.cjs) goes (D-263, second
 * amendment of 2026-12-16): a bot's posts are blanked of every value of its home's Vault again, by fingerprint
 * (vault_fingerprints), so nothing reads or writes the table any more. The values it kept sealed for items changed or
 * deleted while it was in use are not carried over: a fingerprint can't be made without opening the value, which a
 * migration can't (the home's key is with its key keeper).
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw("DROP TABLE IF EXISTS vault_given_items");
};

/** @param {import('knex').Knex} knex */
exports.down = async function down() {
  // The table's rows are gone; 20270202120000_vault_given_items.cjs's down drops it, and its up makes it empty again.
};

exports.contracts = "vault_given_items: nothing in this release reads or writes it. The release before, while it still serves beside this one, reads it to blank a chat's posts; with the table gone that read fails, and a reply that can't be checked is held back (botTurns.js turnSecrets), never posted unblanked; a saved login it fills in is refused with the Vault's error. Its rows are what each chat was given, which this release no longer needs.";
