/**
 * Apps each person reaches at their own address, the event streams Mercbot holds open to them, and what each stream is
 * asked to watch (D-265):
 * - `address`: the account's connection point, for an app whose plugin.json says each account has its own (a Vibe64
 *   workspace's address). Null for every other app, whose address is the catalogue's.
 * - `stream_holder`, `stream_until`: the one server holding the account's event stream, and until when on the
 *   database's clock (a lease renewed while it holds it). Null when no server holds it.
 * - `connector_watches`: what a person asked to be told of through an account's stream (a Vibe64 session's question,
 *   a project's release), `input` being the app's own watch action's input, applied by whichever server holds the
 *   stream. A row goes with its account or its home.
 * The claim reads an app's connected accounts (`plugin_id`, `status`). Only adds (expand): nullable columns, an index and
 * a table the release before never reads.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.schema.alterTable("plugin_accounts", (table) => {
    table.string("address", 300).nullable();
    table.string("stream_holder", 36).nullable();
    table.timestamp("stream_until", { useTz: true }).nullable();
  });
  await knex.raw("CREATE INDEX plugin_accounts_plugin_status_index ON plugin_accounts (plugin_id, status)");
  await knex.raw(`
    CREATE TABLE connector_watches (
      id bigserial PRIMARY KEY,
      workspace_id bigint NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
      account_id bigint NOT NULL REFERENCES plugin_accounts (id) ON DELETE CASCADE,
      input jsonb NOT NULL,
      created_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await knex.raw("CREATE INDEX connector_watches_workspace_id_index ON connector_watches (workspace_id)");
  await knex.raw("CREATE INDEX connector_watches_account_id_index ON connector_watches (account_id)");
};

exports.down = async function down(knex) {
  await knex.raw("DROP TABLE IF EXISTS connector_watches");
  await knex.raw("DROP INDEX IF EXISTS plugin_accounts_plugin_status_index");
  await knex.schema.alterTable("plugin_accounts", (table) => {
    table.dropColumn("stream_until");
    table.dropColumn("stream_holder");
    table.dropColumn("address");
  });
};
