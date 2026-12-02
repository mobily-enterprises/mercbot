/**
 * The ready-made apps' repository read once across servers (D-216, amended): one row says when the next refresh is
 * due, and the server that claims it (SKIP LOCKED, as scripts' timetables are) moves it on and refreshes; the others
 * only take in what it made live. Only adds (expand): a table the release before never reads.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(`create table app_catalogue_claims (
    name varchar(40) primary key,
    due_at timestamptz not null default current_timestamp
  )`);
  await knex.raw("insert into app_catalogue_claims (name) values ('refresh')");
};

exports.down = async function down(knex) {
  await knex.raw("drop table if exists app_catalogue_claims");
};
