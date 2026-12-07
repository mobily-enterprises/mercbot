// readable-check: allow no-transaction-reader - infrastructure: a notice joins the transaction of the call's options, whose commit PostgreSQL delivers it on (pg_notify), and no table resource sends one
// readable-check: allow sql-literal - infrastructure: several notices of a transaction go in one pg_notify statement over their list (unnest), which no table resource sends
// The one channel every notice goes out on.
export const CHANNEL = "mercbot_notices";

/**
 * The topic of a home's news that its apps changed (D-35, 2026-12-07): one installed, published, renamed, given a new
 * picture, removed or brought back, a view retired or brought back, the home's pins changed. Keyed by the home's id;
 * every open page in the home hears it on its bot events (`apps`) and reads the home's apps again.
 */
export const HOME_APPS = "home-apps";

/**
 * A notice as part of a transaction: PostgreSQL delivers it when the transaction commits, drops it
 * if it rolls back, and sends identical ones once. `publish` on the capability goes out at once.
 * @param {{ trx: import("@jskit-ai/database-runtime/server/types").RuntimeKnex }} txOptions the options a handle's
 *   withTransaction hands its work
 * @param {string} topic
 * @param {string | number} key
 * @param {object} event
 */
export function publishIn(txOptions, topic, key, event) {
  return txOptions.trx.raw("select pg_notify(?, ?)", [CHANNEL, JSON.stringify({ topic, key: String(key), event })]);
}

/**
 * Several notices for one key as part of a transaction, in one statement however many (publishIn's, each its own
 * event): a change to several apps of a home at once tells the home of each in the statements one app takes.
 * @param {{ trx: import("@jskit-ai/database-runtime/server/types").RuntimeKnex }} txOptions
 * @param {string} topic
 * @param {string | number} key
 * @param {object[]} events
 */
export function publishEachIn(txOptions, topic, key, events) {
  if (!events.length) return Promise.resolve();
  return txOptions.trx.raw(
    "select pg_notify(?, json_build_object('topic', ?::text, 'key', ?::text, 'event', event::json)::text) from unnest(?::text[]) as event",
    [CHANNEL, topic, String(key), events.map((event) => JSON.stringify(event))]
  );
}
