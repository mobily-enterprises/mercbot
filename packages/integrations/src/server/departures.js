import { passedOn } from "@jskit-ai/resource-runtime/server";

// Someone who leaves a home, or is removed from it, takes the accounts they connected there with them (D-111): every
// account of a home is everyone's in it, so one whose person is gone would go on reading and sending as them. Each is
// withdrawn at its app and the hub, as its bin does, then deleted, and the home's Activity trail says so. Who they
// picked as themselves at an app connected with the home's API credentials (appPeople.js) is forgotten with them, so
// that user isn't shown as taken, or refused, to those who stay, and so is their place in an app's feed (feedPositions.js).

/**
 * The Activity trail's entry for an account taken away with its person, by Mercbot.
 * @param {{ pluginId: string, name: string, label: string | null }} account
 * @param {string} app the app's name
 * @param {string} person who connected it
 */
function departedEntry(account, app, person) {
  return {
    actor: { type: "mercbot", name: "Mercbot" },
    via: { kind: "settings" },
    action: "settings",
    changes: { departedAccount: { app, account: account.label || account.name || "", person } }
  };
}

/**
 * @param {object} dependencies
 * @param {import("./types.js").Accounts} dependencies.accounts
 * @param {{ withdrawAll: (accounts: object[], options: object) => Promise<void> }} dependencies.connections
 * @param {object} dependencies.links the plugin_account_people handle: the home's people's picks (appPeople.js)
 * @param {object} dependencies.feeds the plugin_account_feeds handle: the home's people's places in apps' feeds
 * @param {(homeId: string, options: object) => Promise<Array<string | number>>} dependencies.activeMemberIds
 * @param {(userIds: string[], options: object) => Promise<Map<string, string>>} dependencies.namesOf
 * @param {(pluginId: string) => string} dependencies.appName
 * @param {(entries: object[], options: object) => Promise<void>} dependencies.recordActivities entries of the home's Activity
 *   trail, in one write
 * @param {(reason: string) => object} dependencies.systemContext
 */
export function createDepartures({
  accounts,
  connections,
  links,
  feeds,
  activeMemberIds,
  namesOf,
  appName,
  recordActivities,
  systemContext
}) {
  /**
   * Withdraws and removes every account of the home that someone no longer in it added, and forgets their picks at its
   * apps, in one statement. Run whenever the home's people change, it reads the home as it is, so a removal, a leave,
   * or anything else that ends a membership is the same.
   * @param {string} homeId
   * @returns {Promise<string[]>} the ids of the accounts removed
   */
  async function withdrawDeparted(homeId) {
    const options = { context: systemContext("withdraw and remove the accounts someone no longer in a home connected there").forWorkspace(homeId) };
    const active = (await activeMemberIds(homeId, options)).map(String);
    await links.deleteWhere({ userIdNot: active }, { ...passedOn(options), returning: "none" });
    await feeds.deleteWhere({ userIdNot: active }, { ...passedOn(options), returning: "none" });
    const gone = await accounts.reachable(options, { filters: { userIdNot: active }, tokens: true });
    if (!gone.length) return [];
    const names = await namesOf([...new Set(gone.map((account) => account.userId))], options);
    // The sign-ins withdrawn at their apps together (a Google address two share, once, D-315); the accounts then go, and
    // the Activity says so, in a statement each.
    await connections.withdrawAll(gone, options);
    await accounts.deleteAccounts(gone, options);
    await recordActivities(gone.map((account) => departedEntry(account, appName(account.pluginId), names.get(account.userId) || "Someone")), options);
    return gone.map((account) => account.id);
  }

  return Object.freeze({ withdrawDeparted });
}
