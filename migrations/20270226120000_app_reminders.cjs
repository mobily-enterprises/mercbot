/**
 * The due reminders of the apps' date-and-time fields (D-334, packages/apps/src/server/reminders.js): one row a record and
 * field, written by the data gate in the write's own transaction when the field is set or changed, gone when it's cleared
 * or the record is put away. `at` is the field's moment, `due_at` when the reminder goes (the field's lead before it), and
 * `sent_at` when the apps' background loop sent it, once. The loop reads only the unsent ones whose time has come
 * (ix_app_reminders_due), however many were sent before; the hourly prune takes those whose moment is long past
 * (ix_app_reminders_at). A row goes with its home.
 *
 * Only adds (expand): a new table, which the release before never reads.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(`
    CREATE TABLE app_reminders (
      id bigserial PRIMARY KEY,
      workspace_id bigint NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
      table_id varchar(24) NOT NULL,
      record_id varchar(64) NOT NULL,
      field_id varchar(24) NOT NULL,
      at timestamptz NOT NULL,
      due_at timestamptz NOT NULL,
      sent_at timestamptz,
      CONSTRAINT ux_app_reminders_record UNIQUE (workspace_id, table_id, record_id, field_id)
    )
  `);
  await knex.raw("CREATE INDEX ix_app_reminders_due ON app_reminders (due_at) WHERE sent_at IS NULL");
  await knex.raw("CREATE INDEX ix_app_reminders_at ON app_reminders (at)");
};

exports.down = async function down(knex) {
  await knex.raw("DROP TABLE IF EXISTS app_reminders");
};
