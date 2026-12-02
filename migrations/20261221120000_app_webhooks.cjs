/**
 * Webhooks for apps (D-213): an address an app's script opens for another service to call, and the calls that came,
 * each made a record in the table the app names, where its watching job takes it. Only adds (expand): tables the release
 * before never reads.
 * - app_webhooks: one address of an app by its name, and the table its calls become records of; its seal is worked out from its id and generation, never stored,
 *   and a renewal (generation + 1) or closing it stops the old address answering.
 * - app_webhook_calls: each call once, by the key the caller gives it (or its body's hash), so a repeat is answered
 *   without a second record; and the calls of the last minute and day, which its limits count.
 * - ix_app_webhook_calls_received: the calls past 30 days, removed with scripts' old runs, found without reading the rest.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(`create table app_webhooks (
    id bigserial primary key,
    workspace_id bigint not null references workspaces (id) on delete cascade,
    app_id varchar(24) not null references apps (id) on delete cascade,
    name varchar(40) not null,
    table_id varchar(24) not null references app_tables (id) on delete cascade,
    generation integer not null default 1,
    created_at timestamptz not null default current_timestamp,
    closed_at timestamptz,
    unique (app_id, name)
  )`);
  await knex.raw("create index ix_app_webhooks_workspace on app_webhooks (workspace_id)");
  await knex.raw("create index ix_app_webhooks_table on app_webhooks (table_id)");
  await knex.raw(`create table app_webhook_calls (
    id bigserial primary key,
    workspace_id bigint not null references workspaces (id) on delete cascade,
    webhook_id bigint not null references app_webhooks (id) on delete cascade,
    dedupe_key varchar(200) not null,
    received_at timestamptz not null default current_timestamp,
    unique (webhook_id, dedupe_key)
  )`);
  await knex.raw("create index ix_app_webhook_calls_recent on app_webhook_calls (webhook_id, received_at)");
  await knex.raw("create index ix_app_webhook_calls_received on app_webhook_calls (received_at)");
  await knex.raw("create index ix_app_webhook_calls_workspace on app_webhook_calls (workspace_id)");
};

exports.down = async function down(knex) {
  await knex.raw("drop table if exists app_webhook_calls");
  await knex.raw("drop table if exists app_webhooks");
};
