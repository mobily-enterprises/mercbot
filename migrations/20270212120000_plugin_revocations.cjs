/**
 * Sign-ins withdrawn at their provider that it refused or didn't answer (D-315, packages/integrations/src/server/
 * revocations.js): each long-lived key a removed, disconnected or deleted account held, kept sealed to be withdrawn
 * again, so a failed withdrawal is never only logged. A web server tries the due ones every hour, waiting longer after
 * each failure, and gives one up a week after it was kept. Only adds (expand): a table the release before never reads.
 * - plugin_revocations: one key to withdraw; `provider` the provider's id (PROVIDERS in oauth.js), `token` the key
 *   sealed as accounts' are, `attempts` the tries so far, `next_try_at` its next one.
 * - ix_plugin_revocations_due: the due ones, read without the rest.
 * No foreign key: the account, its person and its home are gone by the time it is retried.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(`create table plugin_revocations (
    id bigserial primary key,
    provider varchar(32) not null,
    token jsonb not null,
    attempts integer not null default 0,
    next_try_at timestamptz not null default current_timestamp,
    created_at timestamptz not null default current_timestamp
  )`);
  await knex.raw("create index ix_plugin_revocations_due on plugin_revocations (next_try_at)");
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("drop table if exists plugin_revocations");
};
