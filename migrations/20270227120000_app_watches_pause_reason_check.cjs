/**
 * What app_watches.pause_reason may hold, said by the database as the code already keeps it: null (a watch running, or
 * paused by a person or its limit) or one of the reasons Mercbot pauses a watch by itself (watches.js PAUSED_BECAUSE):
 * its table removed or private to someone in its chat, its maker gone from the home, its bot or chat archived, or its
 * records failing to be read. Added NOT VALID, which checks every row written from now on and takes its lock only for a
 * moment; the rows already there are checked by 20270227120100_app_watches_pause_reason_validated.cjs, in a transaction
 * of its own. The release before writes only these values. Only adds (expand).
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(`alter table app_watches add constraint ck_app_watches_pause_reason check (pause_reason is null or pause_reason in
    ('table_removed', 'table_private', 'maker_left', 'bot_archived', 'chat_archived', 'read_failed')) not valid`);
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("alter table app_watches drop constraint if exists ck_app_watches_pause_reason");
};
