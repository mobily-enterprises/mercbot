/**
 * Why Mercbot paused a watch by itself (D-134's watches): `pause_reason` says it, for where watches are listed:
 * "table_removed" (its table was removed), "table_private" (someone who can open its chat may not read its table, D-112)
 * or "maker_left" (the person it runs as left the home). Null for a watch running, or paused by a person or its limit.
 * Only adds (expand): a nullable column the release before never reads.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.schema.alterTable("app_watches", (table) => {
    table.string("pause_reason", 32).nullable();
  });
};

exports.down = async function down(knex) {
  await knex.schema.alterTable("app_watches", (table) => {
    table.dropColumn("pause_reason");
  });
};
