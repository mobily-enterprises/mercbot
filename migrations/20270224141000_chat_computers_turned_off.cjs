/**
 * A chat's computer a person turned off from the app (POST …/computer/sleep): who did (`off_by`) and when (`off_at`).
 * Nothing wakes it by itself while it's marked (a screen showing it, or one it stopped under): only a person's Turn on
 * or its bot's own work, and its next start clears the mark. Their account going clears it too.
 *
 * Only adds (expand): the release before reads none of it, and existing rows need no value.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(`
    ALTER TABLE chat_computers
      ADD COLUMN off_by bigint REFERENCES users (id) ON DELETE SET NULL,
      ADD COLUMN off_at timestamp with time zone
  `);
};

exports.down = async function down(knex) {
  await knex.raw("ALTER TABLE chat_computers DROP COLUMN IF EXISTS off_at, DROP COLUMN IF EXISTS off_by");
};
