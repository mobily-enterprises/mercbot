/**
 * Until when an app itself asked a connected account's requests to wait (D-96, packages/integrations/src/server/
 * appRequests.js): `plugin_account_turns.held_until`, set with `next_at` when the app answers busy. A request whose turn
 * is still to come while it holds is waiting on the app; any other wait is the account's own Request pace, and the
 * words a bot and its status line give say which, so a wait Mercbot chose is never said to be the app being busy.
 *
 * Only adds (expand): a nullable column, which PostgreSQL adds without rewriting the table. Rows from before have none,
 * so a hold-off already in force as this runs is said as the pace until the app next answers busy.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw("ALTER TABLE plugin_account_turns ADD COLUMN held_until timestamp with time zone");
  await knex.raw(
    "COMMENT ON COLUMN plugin_account_turns.held_until IS 'Until when the app itself asked this account''s requests to wait (its busy answer); a wait outside it is the account''s Request pace.'"
  );
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("ALTER TABLE plugin_account_turns DROP COLUMN IF EXISTS held_until");
};
