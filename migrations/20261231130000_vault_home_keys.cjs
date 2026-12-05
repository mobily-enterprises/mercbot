/**
 * Each home's own Vault key (D-264), kept only locked by a key keeper (`keeper` names which: Mercbot's own, "local", under
 * MERCBOT_VAULT_KEY, or a copy's own, `mercbot.vault-keeper`). One row per home, made the first time the home seals a
 * Vault value; it goes with its home. Only adds (expand): the release before never reads it.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(`
    CREATE TABLE vault_home_keys (
      id bigserial PRIMARY KEY,
      workspace_id bigint NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
      locked_key text NOT NULL,
      keeper character varying(40) NOT NULL,
      created_at timestamp with time zone NOT NULL DEFAULT now(),
      updated_at timestamp with time zone NOT NULL DEFAULT now(),
      CONSTRAINT vault_home_keys_workspace_unique UNIQUE (workspace_id)
    )
  `);
  await knex.raw("CREATE INDEX vault_home_keys_keeper_index ON vault_home_keys (keeper)");
};

exports.down = async function down(knex) {
  await knex.raw("DROP TABLE IF EXISTS vault_home_keys");
};
