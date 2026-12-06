/**
 * Whether an AI call sent the start every home's bots' requests share (D-274): a bot's reply, the Builder's aside, and
 * a warm-up. A warm-up is skipped only after such a call, since only it keeps that start in a provider's prompt cache.
 * - usage_events gains shared_start, false for every call before it (its partitions follow their table).
 * @param {import('knex').Knex} knex
 */

exports.up = async function up(knex) {
  await knex.raw("alter table usage_events add column shared_start boolean not null default false");
};

exports.down = async function down(knex) {
  await knex.raw("alter table usage_events drop column if exists shared_start");
};
