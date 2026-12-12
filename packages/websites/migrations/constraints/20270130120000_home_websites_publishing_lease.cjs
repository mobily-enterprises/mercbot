/**
 * A home's website's lease (D-84, amended 2026-12-12): a publish or an unpublish claims it in one short transaction,
 * puts the page's copy on the website (or takes it off) with no transaction open and no database connection held, and
 * lets it go in a second short one that records what it did; saving or removing the website claims it for its one
 * transaction. Whatever finds it held is refused, to try again in a moment. A lease ends by itself unless its server
 * renews it (websites.js LEASE_SECONDS), so one whose server stopped mid-upload (D-19) holds the website no longer
 * than that. These replace holding the home_websites row FOR UPDATE through the upload, which kept a connection for as
 * long as the upload took.
 * - publishing_until: when the lease ends; none, or past, and the website is free.
 * - publishing_by: the publish or change holding it, which alone renews it and lets it go.
 *
 * Only adds (expand): two nullable columns the release before never reads. Added in a transaction of its own with a
 * short lock_timeout, so it fails rather than queueing a home's publishes behind a long query on the table.
 * @param {import('knex').Knex} knex
 */

const LOCK_TIMEOUT = "5s";

exports.up = async function up(knex) {
  await knex.transaction(async (trx) => {
    await trx.raw(`set local lock_timeout = '${LOCK_TIMEOUT}'`);
    await trx.raw("alter table home_websites add column if not exists publishing_until timestamptz, add column if not exists publishing_by varchar(64)");
  });
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("alter table home_websites drop column if exists publishing_until, drop column if exists publishing_by");
};

// The columns are added in a transaction of its own, so its lock_timeout ends with it.
exports.config = { transaction: false };
