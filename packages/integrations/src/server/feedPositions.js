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
      { filters: { accountId: String(account.id), userId }, fields: ["id", "position", "readAt"], page: { size: 1 } },
      passedOn(options)
    );
    return row ? { id: String(row.id), position: row.position, readAt: row.readAt } : null;
  }

  /**
   * Keeps the call's person's place in the account's feed, in place of the one before. With `after`, the place the
   * reader read from (feedPosition's answer, null for none), it's a claim (D-15): kept only while the place is still that
   * one, compared by the write itself, so of two readers of the same place on two servers one keeps it and the other is
   * told it lost (false), and reads again from the winner's place rather than hand the same mail twice. Answers whether
   * it was kept.
   * @param {string} accountId
   * @param {object} position the reader's place, e.g. `{ cursor, seen }`
   * @param {object} options
   * @param {{ after?: { id: string, readAt: string } | null }} [claim]
   * @returns {Promise<boolean>}
   */
  async function keepFeedPosition(accountId, position, options, claim = {}) {
    const account = await accounts.reachableAccount(accountId, options);
    const userId = me(options);
    if (!userId || !position) return false;
    const row = { accountId: String(account.id), userId, position, readAt: new Date().toISOString() };
    const keys = ["workspaceId", "accountId", "userId"];
    if (!Object.hasOwn(claim, "after")) {
      await feeds.createMany([row], { ...passedOn(options), onConflict: { keys, action: "merge", merge: ["position", "readAt"] }, returning: "none" });
      return true;
    }
    if (claim.after) {
      const written = await feeds.patch(String(claim.after.id), { position, readAt: row.readAt }, {
        ...passedOn(options),
        // The row is the call's person's own, on this account: an id naming another person's place, or another
        // account's, keeps nothing.
        onlyIf: { readAt: claim.after.readAt, accountId: row.accountId, userId },
        returning: "id"
      });
      return written != null;
    }
    // None kept before: the first reader's place is made; a second's, made meanwhile, is left as the first made it.
    const made = await feeds.createMany([row], { ...passedOn(options), onConflict: { keys, action: "ignore" }, returning: "ids" });
    return Boolean(made?.length);
  }

  return Object.freeze({
    feedPosition,
    keepFeedPosition
  });
}
