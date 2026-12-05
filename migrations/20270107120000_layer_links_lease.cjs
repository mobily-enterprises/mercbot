/**
 * A linked calendar's or address book's lease (D-15, the review of 5 Dec 2026): every sync of one link, the schedule's
 * turn as a part's Sync, an app's button or a bot's link, on whichever server, first claims its row's lease, so two
 * syncs never read it at once and make the same events or contacts twice (layerSchedule.js `lease`). A lease ends by
 * itself (`lease_until`), so a server that stopped mid-sync holds nothing for long. Only adds (expand): two nullable
 * columns the release before never reads.
 * - lease_until: when the lease ends; none, or past, and it is free.
 * - lease_token: the sync holding it, which alone lets it go.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw("alter table layer_links add column if not exists lease_until timestamptz, add column if not exists lease_token varchar(64)");
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("alter table layer_links drop column if exists lease_until, drop column if exists lease_token");
};
