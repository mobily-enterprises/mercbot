/**
 * The counters of the apps' sequence fields (D-334, packages/apps/src/server/sequences.js): one row a field, holding the
 * number its table's next record gets. The data gate locks a field's row in the create's own transaction and moves it on
 * by the records it makes, so two records made at once, on two servers, never share a number; a create that fails
 * leaves the row as it was. A draft's practice copy (D-71) counts in rows of its own (`copy_id`, '' for the home's own),
 * which go with the copy. A row goes with its home.
 *
 * Only adds (expand): a new table, which the release before never reads.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(`
    CREATE TABLE app_sequences (
      id bigserial PRIMARY KEY,
      workspace_id bigint NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
      copy_id varchar(24) NOT NULL DEFAULT '',
      field_id varchar(24) NOT NULL,
      next bigint NOT NULL,
      CONSTRAINT ux_app_sequences_field UNIQUE (workspace_id, copy_id, field_id)
    )
  `);
  await knex.raw("CREATE INDEX ix_app_sequences_copy ON app_sequences (copy_id) WHERE copy_id <> ''");
};

exports.down = async function down(knex) {
  await knex.raw("DROP TABLE IF EXISTS app_sequences");
};
