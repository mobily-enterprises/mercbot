/**
 * The tests of typed credentials each account made (an Email account's Test button, D-257), counted here so that every
 * server keeps to the same five an account in ten minutes (D-15) and no server's memory grows with them
 * (credentials.js testCredentials). A test is one row; the next test of the account removes its rows older than the
 * window, so an account keeps at most five. A row goes with its account or its home. Only adds (expand): a table the
 * release before never reads.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(`
    CREATE TABLE credential_tests (
      id bigserial PRIMARY KEY,
      workspace_id bigint NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
      account_id bigint NOT NULL REFERENCES plugin_accounts (id) ON DELETE CASCADE,
      tested_at timestamp with time zone NOT NULL DEFAULT now()
    )
  `);
  await knex.raw("CREATE INDEX credential_tests_account_tested_index ON credential_tests (account_id, tested_at)");
  await knex.raw("CREATE INDEX credential_tests_workspace_id_index ON credential_tests (workspace_id)");
};

exports.down = async function down(knex) {
  await knex.raw("DROP TABLE IF EXISTS credential_tests");
};
