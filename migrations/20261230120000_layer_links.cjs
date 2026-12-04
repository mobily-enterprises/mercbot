/**
 * The layers' schedule (D-254): each home's linked calendars and address books, by the record that keeps each in the
 * home's shared tables, with who linked it and when it is next brought up to date, so the platform keeps them current
 * with no app's job, a server at a time (claimed with SKIP LOCKED). Only adds (expand): a table the release before
 * never reads.
 * - layer_links: one linked calendar or address book; `next_sync_at` its turn, which a provider's notice or an app's
 *   nudge brings forward to now.
 * - ix_layer_links_due: the links whose turn has come, read without the rest.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(`create table layer_links (
    id bigserial primary key,
    workspace_id bigint not null references workspaces (id) on delete cascade,
    kind varchar(20) not null,
    record_id varchar(64) not null,
    linked_by_user_id bigint references users (id) on delete set null,
    next_sync_at timestamptz not null default current_timestamp,
    created_at timestamptz not null default current_timestamp,
    unique (workspace_id, kind, record_id),
    check (kind in ('calendars', 'address_books'))
  )`);
  await knex.raw("create index ix_layer_links_due on layer_links (next_sync_at)");
};

exports.down = async function down(knex) {
  await knex.raw("drop table if exists layer_links");
};
