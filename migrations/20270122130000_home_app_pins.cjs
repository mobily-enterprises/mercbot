/**
 * The home's pinned apps (D-35, amended 2026-12-07: pins belong to the home, not to each person).
 * - home_app_pins: one ordered list a home, the same for everyone in it; a row an app, at its `position`. Goes with its
 *   home and with its app. A pin of a removed app stays, to come back with it (D-149).
 *
 * Only adds (expand): a new table the release before never reads, filled from app_pins, which stays as it is (nothing
 * reads or writes it from this release on). Each home's list is every member's pins together, of live and removed apps
 * alike, each app once, in the order each app was first pinned (its lowest app_pins id), positions 0, 1, 2… The fill
 * is one statement that skips an app its home has already, so a run this migration didn't finish runs again as it
 * would have, and running it again changes nothing. A pin changed on the release before while it still serves stays
 * in app_pins alone.
 * @param {import('knex').Knex} knex
 */

exports.up = async function up(knex) {
  await knex.raw(`create table if not exists home_app_pins (
    id bigserial primary key,
    workspace_id bigint not null references workspaces (id) on delete cascade,
    app_id character varying(24) not null references apps (id) on delete cascade,
    "position" integer not null default 0,
    created_at timestamptz not null default now()
  )`);
  await knex.raw("create unique index if not exists ux_home_app_pins_key on home_app_pins (workspace_id, app_id)");
  await knex.raw(`insert into home_app_pins (workspace_id, app_id, "position")
    select workspace_id, app_id, (row_number() over (partition by workspace_id order by min(id)) - 1)::integer
    from app_pins
    group by workspace_id, app_id
    on conflict (workspace_id, app_id) do nothing`);
};

exports.down = async function down(knex) {
  await knex.raw("drop table if exists home_app_pins");
};
