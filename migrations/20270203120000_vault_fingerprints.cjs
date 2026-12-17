/**
 * The Vault's fingerprints (D-263, second amendment of 2026-12-16): a bot's posts are blanked of every login's password
 * and secret's value in its home's Vault without opening any of them. `vault_fingerprints` keeps, per value, its length,
 * a keyed rolling tag and a keyed fingerprint (HMAC-SHA256 under a key derived from the home's own Vault key, D-264),
 * never the value or a plain hash of it. `item_id` is the item whose value it is, with no foreign key: when the item's
 * value changes or the item is deleted its row stays, `retired_at` set, so the old value, which a chat may hold or its
 * site may still take, stays blanked for as long as the home. One current row per item
 * (ux_vault_fingerprints_current); the turn's one read of a home's fingerprints is ix_vault_fingerprints_home's alone.
 *
 * `vault_items.fingerprinted_iv` is the sealed value (its `iv`) the item's fingerprint was made from: an item whose
 * sealed value has another iv (one saved before fingerprints, or written by the release before) is fingerprinted the
 * first time its home's posts are blanked, its value opened that once (accountService.js vaultBlanker); the index that
 * finds them is 20270203120100_vault_items_unfingerprinted_index.cjs.
 *
 * Only adds (expand): a new table, and a nullable column the release before never reads.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(String.raw`
CREATE TABLE vault_fingerprints (
  id bigserial PRIMARY KEY,
  workspace_id bigint NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  item_id bigint,
  length integer NOT NULL,
  tag integer NOT NULL,
  fingerprint varchar(44) NOT NULL,
  retired_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  CONSTRAINT ck_vault_fingerprints_length CHECK (length >= 4)
);
CREATE INDEX ix_vault_fingerprints_home ON vault_fingerprints (workspace_id, length, tag, fingerprint);
CREATE UNIQUE INDEX ux_vault_fingerprints_current ON vault_fingerprints (workspace_id, item_id) WHERE retired_at IS NULL;
ALTER TABLE vault_items ADD COLUMN fingerprinted_iv varchar(40);
`);
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("ALTER TABLE vault_items DROP COLUMN IF EXISTS fingerprinted_iv");
  await knex.raw("DROP TABLE IF EXISTS vault_fingerprints");
};
