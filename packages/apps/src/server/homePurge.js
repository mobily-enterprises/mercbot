// A home's apps' records live in AnyAPI's tables under the home's tenant (`ws:<home>`, and `ws:<home>:p:<copy>` for each
// practice copy, anyapi.js), which no foreign key ties to the home, so nothing in the database deletes them with it
// (D-314). A home goes only with its owner's account, so a deleted account's homes take theirs as it goes (JSKIT's
// account.deleting); what homes deleted before this left, a migration deleted once (20270213120000).

const CLEARED = ["any_records", "any_links"];

/**
 * @param {object} dependencies
 * @param {{ tenantsOf: Function, clearSome: Function, dropTenant: Function }} dependencies.anyapi
 * @param {{ listForUserId: (userId: string, options: object) => Promise<Array<{ id: string, ownerUserId: string }>> }} dependencies.workspaces
 *   the homes a deleted account owned
 * @param {{ context: object }} dependencies.options a system context's, for reading those homes
 */
export function createHomePurge({ anyapi, workspaces, options }) {
  /** Deletes every record, link, key and slot of the homes `homeIds`, their practice copies' too, a batch at a time. */
  async function purgeHomes(homeIds) {
    for (const tenant of await anyapi.tenantsOf(homeIds)) {
      for (const table of CLEARED) {
        let more = true;
        while (more) more = await anyapi.clearSome(tenant, table);
      }
      await anyapi.dropTenant(tenant);
    }
  }

  /**
   * The `account.deleting` listener (JSKIT's users-core, once every package agreed to an account's deletion): the homes
   * the person owns go with the account (workspaces.owner_user_id cascades), and their apps' records go first, wholly,
   * in the deletion's request. A failure stops the deletion with the error; the account stays, and asking again finishes.
   */
  const accountDeleting = Object.freeze({
    id: "mercbot.apps.account-deleting",
    matches: (event) => event.type === "account.deleting",
    async handle(event) {
      const userId = String(event.userId);
      // The workspaces repository lists a person's homes, not the ones they own: those are told apart here.
      const owned = (await workspaces.listForUserId(userId, options)).filter((home) => String(home.ownerUserId) === userId);
      await purgeHomes(owned.map((home) => String(home.id)));
    }
  });

  return Object.freeze({ accountDeleting });
}
