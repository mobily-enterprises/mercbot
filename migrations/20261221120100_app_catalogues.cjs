/**
 * BotApps from their own repository (D-216): each commit of the ready-made apps' repository this copy checked, with
 * the apps it holds and whether they passed. Only adds (expand): a table the release before never reads.
 * - app_catalogues: the repository, the commit, its apps (as their files say), its state (live, the one copies use;
 *   refused, with its problems; old, a live one since replaced) and when it was checked.
 * - ux_app_catalogues_live: at most one live.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(`create table app_catalogues (
    id bigserial primary key,
    repository varchar(200) not null,
    commit_sha varchar(64) not null,
    templates jsonb not null default '[]'::jsonb,
    state varchar(16) not null,
    problems jsonb not null default '[]'::jsonb,
    checked_at timestamptz not null default current_timestamp
  )`);
  await knex.raw("create unique index ux_app_catalogues_live on app_catalogues (state) where state = 'live'");
  await knex.raw("create index ix_app_catalogues_commit on app_catalogues (repository, commit_sha)");
};

exports.down = async function down(knex) {
  await knex.raw("drop table if exists app_catalogues");
};
