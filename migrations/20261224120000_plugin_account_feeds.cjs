/**
 * Where each person last read an app's events feed (D-225, packages/integrations/src/server/feedPositions.js): Sedna's
 * feed can't be read from its beginning (it answers 500 after about ten seconds) or back from its newest event, only
 * forward from a cursor, so a person's "recent" mail starts at the newest event the first time and goes on from here.
 * `position` is the reader's place, `{ cursor, seen }` (the page it stopped on and that page's events already read),
 * `read_at` when it was kept. A row goes with its account, its
 * person or its home.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(`
    CREATE TABLE plugin_account_feeds (
      id bigserial PRIMARY KEY,
      workspace_id bigint NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
      account_id bigint NOT NULL REFERENCES plugin_accounts (id) ON DELETE CASCADE,
      user_id bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      position jsonb NOT NULL,
      read_at timestamp with time zone NOT NULL,
      CONSTRAINT plugin_account_feeds_person_unique UNIQUE (workspace_id, account_id, user_id)
    )
  `);
  await knex.raw("CREATE INDEX plugin_account_feeds_account_id_index ON plugin_account_feeds (account_id)");
  await knex.raw("CREATE INDEX plugin_account_feeds_user_id_index ON plugin_account_feeds (user_id)");
};

exports.down = async function down(knex) {
  await knex.raw("DROP TABLE IF EXISTS plugin_account_feeds");
};
