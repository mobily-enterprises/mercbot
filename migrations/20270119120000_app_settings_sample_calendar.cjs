/**
 * Every home gets Calendar, the sample app, with its bot Planner (D-277): a new home with its starter apps (D-130), one
 * made before, at its next open. `sample_calendar_at` says when this home got it, or found it had one already, so it's
 * added once and never again after it's removed. Only adds (expand): a nullable column the release before never reads.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.schema.alterTable("app_settings", (table) => {
    table.timestamp("sample_calendar_at", { useTz: true }).nullable();
  });
};

exports.down = async function down(knex) {
  await knex.schema.alterTable("app_settings", (table) => {
    table.dropColumn("sample_calendar_at");
  });
};
