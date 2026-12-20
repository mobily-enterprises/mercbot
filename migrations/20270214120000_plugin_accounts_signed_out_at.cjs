/**
 * Since when an account has needed signing in again (D-317, amended): a home's working copy of its Google Drive on a
 * server, with the saves waiting there, goes once its account has needed signing in for 24 hours. Only adds (expand).
 * - plugin_accounts.signed_out_at: when the account's status last turned from connected (or when it was made, not
 *   connected); null while it's connected. A trigger stamps it whenever the status changes, whatever the write sent and
 *   whichever release wrote it, so every sign-out counts (a refused renewal, the app turning its key down, a disconnect,
 *   the hub's sign-ins unlinked), and a sign-out written again keeps the first time.
 * Accounts signed out before now count from this migration.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw("alter table plugin_accounts add column signed_out_at timestamptz");
  await knex.raw("update plugin_accounts set signed_out_at = current_timestamp where status <> 'connected'");
  await knex.raw(`create function plugin_accounts_signed_out() returns trigger
  language plpgsql
  as $$
  begin
    if tg_op = 'INSERT' or new.status is distinct from old.status then
      new.signed_out_at := case when new.status = 'connected' then null else current_timestamp end;
    end if;
    return new;
  end
  $$`);
  await knex.raw(`create trigger plugin_accounts_signed_out before insert or update on plugin_accounts
    for each row execute function plugin_accounts_signed_out()`);
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("drop trigger if exists plugin_accounts_signed_out on plugin_accounts");
  await knex.raw("drop function if exists plugin_accounts_signed_out()");
  await knex.raw("alter table plugin_accounts drop column if exists signed_out_at");
};
