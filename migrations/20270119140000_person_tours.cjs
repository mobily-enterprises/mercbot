/**
 * The guided tours each person sees once (D-278), on any device, home or server.
 * - person_tours: one row per person who has a tour due or has seen one. apps_due is the apps tour due to them:
 *   "whats_new" for everyone already here when this runs (the backfill below), "welcome" for someone who joined after
 *   and has seen it (until then their welcome chat decides, not a row); apps_seen_at is when they last saw or skipped
 *   it, null while it's due. Goes with its person.
 *
 * Only adds (expand): a new table the release before never reads, and its rows. The backfill is one statement over
 * users, a person each, which skips anyone with a row already, so a run this migration didn't finish runs again as it
 * would have. Someone who signs up on the release before, while it still serves, has no row: the new release counts
 * them as new, their tour the welcome one.
 * @param {import('knex').Knex} knex
 */

exports.up = async function up(knex) {
  await knex.raw(`create table if not exists person_tours (
    id bigserial primary key,
    user_id bigint not null references users (id) on delete cascade,
    apps_due character varying(16),
    apps_seen_at timestamptz,
    constraint person_tours_apps_due_check check (apps_due in ('welcome', 'whats_new'))
  )`);
  await knex.raw("create unique index if not exists ux_person_tours_key on person_tours (user_id)");
  await knex.raw("insert into person_tours (user_id, apps_due) select id, 'whats_new' from users on conflict (user_id) do nothing");
};

exports.down = async function down(knex) {
  await knex.raw("drop table if exists person_tours");
};
