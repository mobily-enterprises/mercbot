/**
 * Making an app (D-324, the owner, 21 Dec 2026): `conversations.building_until` is when a chat making an app stops being
 * one if nothing happens before (packages/bots/src/server/building.js). While it's ahead, the chat's history is never
 * summarised and a reply reads up to 700,000 tokens of it.
 *
 * Only adds (expand): a nullable column with no default, which PostgreSQL adds without rewriting the table.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw("ALTER TABLE conversations ADD COLUMN building_until timestamptz");
  await knex.raw(
    "COMMENT ON COLUMN conversations.building_until IS 'A chat making an app: until when it keeps its whole history, unsummarised; null when it is not making one.'"
  );
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("ALTER TABLE conversations DROP COLUMN building_until");
};
