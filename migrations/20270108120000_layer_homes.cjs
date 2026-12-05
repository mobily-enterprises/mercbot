/**
 * The homes whose linked calendars and address books the layers' schedule looks for (D-254, the review of 5 Dec 2026):
 * a calendar the old Calendar app kept is moved into the home's shared calendars by that app's update (upgrade
 * calendar-layer), which copies it as rows of the home's own, with no link on the platform's schedule; nothing else
 * makes a linked row but the layer, which puts it on the schedule itself. So the schedule looks at each home that may
 * hold such a calendar (layerSchedule.js `adoptDue`), every hour, a few homes a look, and puts each linked calendar or
 * address book not on it yet on it; a home with no old Calendar left leaves this list once looked at. Only adds (expand):
 * a new table, filled once with the homes that have an old Calendar's calendars or shared calendars or address books.
 * - layer_homes: one home; `next_look_at` its next look.
 * - ix_layer_homes_due: the homes whose look has come, read without the rest.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(`create table layer_homes (
    id bigserial primary key,
    workspace_id bigint not null unique references workspaces (id) on delete cascade,
    next_look_at timestamptz not null default current_timestamp,
    created_at timestamptz not null default current_timestamp
  )`);
  await knex.raw("create index ix_layer_homes_due on layer_homes (next_look_at)");
  await knex.raw(`insert into layer_homes (workspace_id)
    select distinct workspace_id from app_tables where obsolete_at is null and key in ('cal_calendars', 'calendars', 'address_books')
    on conflict (workspace_id) do nothing`);
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("drop table if exists layer_homes");
};
