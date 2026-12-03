import { passedOn } from "@jskit-ai/resource-runtime/server";

// Where each person last read an app's events feed (D-225), for an app whose feed is read only forward from a cursor:
// Sedna's, for a person's "recent" mail. One row a person and account (plugin_account_feeds), kept to the call's home.

/**
 * @param {object} dependencies
 * @param {object} dependencies.accounts accounts.js
 * @param {object} dependencies.feeds the plugin_account_feeds handle, kept to the call's home
 */
export function createFeedPositions({ accounts, feeds }) {
  const me = (options) => String(accounts.personOf(options) || "");

  /**
   * The call's person's place in the account's feed: `{ position, readAt }`, `position` as the reader kept it, or null
   * before their first read.
   * @param {string} accountId
   * @param {object} options
   */
  async function feedPosition(accountId, options) {
    const account = await accounts.reachableAccount(accountId, options);
    const userId = me(options);
    if (!userId) return null;
    const { records: [row] } = await feeds.query(
      { filters: { accountId: String(account.id), userId }, fields: ["position", "readAt"], page: { size: 1 } },
      passedOn(options)
    );
    return row ? { position: row.position, readAt: row.readAt } : null;
  }

  /**
   * Keeps the call's person's place in the account's feed, in place of the one before.
   * @param {string} accountId
   * @param {object} position the reader's place, e.g. `{ cursor, seen }`
   * @param {object} options
   */
  async function keepFeedPosition(accountId, position, options) {
    const account = await accounts.reachableAccount(accountId, options);
    const userId = me(options);
    if (!userId || !position) return;
    await feeds.createMany([{ accountId: String(account.id), userId, position, readAt: new Date().toISOString() }], {
      ...passedOn(options),
      onConflict: { keys: ["workspaceId", "accountId", "userId"], action: "merge", merge: ["position", "readAt"] },
      returning: "none"
    });
  }

  return Object.freeze({
    feedPosition,
    keepFeedPosition
  });
}
