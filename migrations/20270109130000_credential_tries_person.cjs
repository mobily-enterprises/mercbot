/**
 * Whose try of a typed password each credential_tests row is, and whether it was a save or a Test (D-257, amended by the
 * security pass): a person's saves and Tests of Email and DAV credentials are counted together, ten in ten minutes
 * across every account and home of theirs, beside each account's five Tests (credentials.js). A row goes with its person
 * as with its account or its home. Rows made before have no person and are a Test's, which they were. Only adds
 * (expand): the release before writes rows without them, which read as before.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(`
    ALTER TABLE credential_tests
      ADD COLUMN user_id bigint REFERENCES users (id) ON DELETE CASCADE,
      ADD COLUMN what character varying(8) NOT NULL DEFAULT 'test',
      ADD CONSTRAINT ck_credential_tests_what CHECK (what IN ('test', 'save'))
  `);
  await knex.raw("CREATE INDEX credential_tests_user_tested_index ON credential_tests (user_id, tested_at)");
};

exports.down = async function down(knex) {
  await knex.raw("DROP INDEX IF EXISTS credential_tests_user_tested_index");
  await knex.raw("ALTER TABLE credential_tests DROP CONSTRAINT IF EXISTS ck_credential_tests_what, DROP COLUMN IF EXISTS what, DROP COLUMN IF EXISTS user_id");
};
