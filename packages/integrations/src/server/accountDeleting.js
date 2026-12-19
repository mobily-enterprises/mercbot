/**
 * The `account.deleting` listener (JSKIT's users-core, once every package agreed to an account's deletion) that withdraws
 * the connected accounts going with it before the database deletes them (D-315): every account the person added, in any
 * home, and every account of the homes they own, which go with them. Each is withdrawn as its bin withdraws it
 * (connections.withdraw): its key is withdrawn at its provider, or kept to be tried again when the provider refuses or
 * doesn't answer, so the deletion never waits on Google; and a home that stays forgets what its calendars and address
 * books kept of it. A home the person owns forgets nothing piecemeal: all its apps' records go with it (D-314, the apps'
 * own account.deleting listener, which runs first). A few reads, whatever the number of homes, then the withdrawals
 * together (connections.withdrawAll): AT_ONCE at a time, so a slow provider keeps the deletion waiting for one answer a
 * wave, not one an account, and a Google address's grant withdrawn once, unless an account that stays signs in as it.
 * @param {object} dependencies
 * @param {{ goingWith: (userId: string, homeIds: string[], options: object) => Promise<object[]> }} dependencies.accounts
 * @param {{ withdrawAll: (accounts: object[], options: object) => Promise<void> }} dependencies.connections
 * @param {{ listForUserId: (userId: string, options: object) => Promise<Array<{ id: string, ownerUserId: string }>> }} dependencies.workspaces
 * @param {{ context: object }} dependencies.options
 */
export function createAccountDeletingWithdrawal({ accounts, connections, workspaces, options }) {
  function matches(event) {
    return event.type === "account.deleting";
  }
  async function handle(event) {
    const userId = String(event.userId);
    // The workspaces repository lists a person's homes, not the ones they own: those are a few of a few, told apart here.
    const owned = (await workspaces.listForUserId(userId, options)).filter((home) => String(home.ownerUserId) === userId);
    const ownedIds = owned.map((home) => String(home.id));
    const going = await accounts.goingWith(userId, ownedIds, options);
    const withHome = ({ workspaceId, ...account }) => (ownedIds.includes(workspaceId) ? account : { ...account, workspaceId });
    await connections.withdrawAll(going.map(withHome), options);
  }
  return Object.freeze({
    id: "mercbot.integrations.account-deleting",
    matches,
    handle
  });
}
