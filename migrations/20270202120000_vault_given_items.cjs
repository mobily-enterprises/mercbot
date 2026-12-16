/**
 * Which of the home's Vault items each chat was given (D-263, amended 2026-12-16): a bot can only repeat a value its
 * chat was given, so a turn's posts are blanked of those items' values alone. A row per chat and item, by the item's
 * id, never its value: written when a value reaches the chat (a saved login filled into its computer's page, a login
 * saved from its secure form). `sees_current` says the chat was given the item's value as it is now; when the item's
 * value is changed or the item deleted, the value the chat saw is kept in `retired`, sealed as the Vault seals it (never
 * in the clear), so it stays blanked there. No foreign key to vault_items, so a deleted item's row keeps it. Deleting
 * the chat forgets its rows.
 *
 * Only adds (expand): a new table nothing reads before this release.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(String.raw`
CREATE TABLE vault_given_items (
  id bigserial PRIMARY KEY,
  workspace_id bigint NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  conversation_id bigint NOT NULL,
  item_id bigint NOT NULL,
  sees_current boolean DEFAULT true NOT NULL,
  retired jsonb DEFAULT '[]'::jsonb NOT NULL,
  first_given_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  CONSTRAINT vault_given_items_conversation_foreign FOREIGN KEY (conversation_id, workspace_id) REFERENCES conversations (id, workspace_id) ON DELETE CASCADE,
  CONSTRAINT vault_given_items_conversation_item_unique UNIQUE (conversation_id, workspace_id, item_id),
  CONSTRAINT vault_given_items_retired_list CHECK (jsonb_typeof(retired) = 'array')
);
CREATE INDEX ix_vault_given_items_item ON vault_given_items (workspace_id, item_id);
`);
};

exports.down = async function down(knex) {
  await knex.raw("DROP TABLE IF EXISTS vault_given_items");
};
