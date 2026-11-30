/**
 * An app's data moves with its template's new versions (D-169): `apps.template_upgrades`, the ids of its template's
 * upgrades it has run (or, installed after them, never needed), beside `template_version`, so an update runs each of the
 * others once, in the update's own transaction. Only adds (expand): a column the release before never reads, empty for
 * every app there is, whose templates had no upgrades before it.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw("alter table apps add column template_upgrades jsonb not null default '[]'::jsonb");
};

exports.down = async function down(knex) {
  await knex.raw("alter table apps drop column if exists template_upgrades");
};
