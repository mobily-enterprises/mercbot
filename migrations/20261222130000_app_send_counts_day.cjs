/**
 * app_send_counts (day): the hourly sweep removes apps' send counts past their 90 days, a thousand at a time, oldest days
 * first (appSending.js prune). The table's only other index, (app_id, day, what), leads with the app, so each batch read
 * every app's counts of every day. Built CONCURRENTLY, outside a transaction, so sends keep being counted while it builds.
 * Only adds (expand).
 */

/** @param {import('knex').Knex} knex */
exports.up = async function up(knex) {
  await knex.raw("CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_app_send_counts_day ON app_send_counts (day)");
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("DROP INDEX CONCURRENTLY IF EXISTS ix_app_send_counts_day");
};

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
