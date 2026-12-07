/**
 * What of a home's internet day its commands' gateways have taken (D-127, amended 2026-12-07).
 * - internet_days.bytes_taken: the bytes the home's gateways took from its day, a share at a time, before letting them
 *   through; a share is taken only while the day's taken bytes are below its limit, in one statement on the day's row,
 *   so every gateway on every server takes from the same figure. What a gateway took but didn't use goes back as it
 *   closes. bytes_in and bytes_out stay what was received and sent.
 *
 * Only adds (expand): a column with a default, which the release before neither reads nor writes. Each day already
 * counted starts from what it used, so a day that is spent stays spent.
 * @param {import('knex').Knex} knex
 */

exports.up = async function up(knex) {
  await knex.raw("alter table internet_days add column if not exists bytes_taken bigint default 0 not null");
  await knex.raw("update internet_days set bytes_taken = bytes_in + bytes_out where bytes_taken < bytes_in + bytes_out");
};

exports.down = async function down(knex) {
  await knex.raw("alter table internet_days drop column if exists bytes_taken");
};
