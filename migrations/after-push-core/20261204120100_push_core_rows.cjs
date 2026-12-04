/**
 * Every device and setting Mercbot kept for notifications, in push-core's tables (D-262), which its migrations just
 * made: this folder runs after push-core's (package.json `jskit.migrations`), and 20261204120000_push_tables_aside.cjs
 * put Mercbot's own aside before them. One statement each, whatever the rows:
 * - a device is push-core's `webpush` device: its push address is the token, found by push-core's hash of
 *   "webpush:<address>"; its keys, label, failures and age stay, and the time it was added is when it was last seen;
 * - a setting lists the kinds turned off ("results", "waiting", "messages": Mercbot's three switches), with the text
 *   shown or not and the quiet hours as they were.
 * Then Mercbot's tables go. Subscriptions keep working: the server's keys stay the ones made from MERCBOT_PUSH_SECRET.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(`
    insert into push_devices (user_id, kind, token, token_hash, p256dh, auth, label, failures, last_seen_at, created_at, updated_at)
    select user_id, 'webpush', endpoint, encode(sha256(convert_to('webpush:' || endpoint, 'UTF8')), 'hex'),
      p256dh, auth, nullif(label, ''), failures, created_at, created_at, coalesce(last_sent_at, created_at)
    from push_devices_before_core
    order by id`);
  await knex.raw(`
    insert into push_settings (user_id, kinds_off, show_text, quiet_from, quiet_to, time_zone, created_at, updated_at)
    select user_id,
      concat_ws(',', case when not results then 'results' end, case when not waiting then 'waiting' end,
        case when not messages then 'messages' end),
      show_text, quiet_from, quiet_to, time_zone, updated_at, updated_at
    from push_settings_before_core
    order by id`);
  await knex.raw("drop table push_devices_before_core");
  await knex.raw("drop table push_settings_before_core");
};

exports.contracts = "Drops Mercbot's own push tables, put aside by 20261204120000_push_tables_aside.cjs,, once every row is in push-core's (D-262).";

// Mercbot's own tables don't come back: push-core's hold the rows now.
exports.down = async function down() {};
