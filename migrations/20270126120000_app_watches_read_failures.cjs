/**
 * How many claims running a watch's changed records failed to be read (watches.js READ_TRIES): at three it's paused,
 * `pause_reason` "read_failed", so it never holds up the watches after it. Back to 0 once a read works, or it's resumed.
 * Only adds (expand): a column with a default the release before never reads.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.schema.alterTable("app_watches", (table) => {
    table.integer("read_failures").notNullable().defaultTo(0);
  });
};

exports.down = async function down(knex) {
  await knex.schema.alterTable("app_watches", (table) => {
    table.dropColumn("read_failures");
  });
};
