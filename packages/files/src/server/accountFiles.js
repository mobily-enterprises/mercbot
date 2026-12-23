import { FilesError } from "./fileStore.js";

/**
 * The `account.deleting` listener (JSKIT's users-core, once every package agreed to an account's deletion) that removes
 * the files of the homes going with the account: the homes the person owns, which the database deletes with them.
 * Only a home kept on Mercbot's own storage is emptied here; one kept in the person's own storage (Google Drive,
 * WebDAV) is theirs and stays there, and the working copies servers keep of it go at each server's next sweep, once the
 * home's row has gone with it (remoteMounts.js, storageSettings.kept, D-317). Two reads, whatever the number of homes.
 * While Mercbot's storage can't be reached, nothing could find those files once the homes' rows are gone, so the
 * deletion is refused, saying so: at `account.deletion-check`, before any package removes anything, and again at
 * `account.deleting`, never passing quietly.
 * @param {object} dependencies
 * @param {{ available: () => Promise<boolean>, removeOwnFolder: (homeId: string) => Promise<void> }} dependencies.store
 * @param {(workspaceIds: string[], options: object) => Promise<Map<string, string>>} dependencies.storageKinds
 * @param {{ listForUserId: (userId: string, options: object) => Promise<Array<{ id: string, ownerUserId: string }>> }} dependencies.workspaces
 * @param {{ context: object }} dependencies.options
 */
export function createAccountFilesCleanup({ store, storageKinds, workspaces, options }) {
  function matches(event) {
    return event.type === "account.deletion-check" || event.type === "account.deleting";
  }
  async function handle(event) {
    const userId = String(event.userId);
    // The workspaces repository lists a person's homes, not the ones they own: those are a few of a few, told apart here.
    const owned = (await workspaces.listForUserId(userId, options)).filter((home) => String(home.ownerUserId) === userId);
    if (owned.length === 0) return;
    const kinds = await storageKinds(owned.map((home) => String(home.id)), options);
    const onMercbot = owned.filter((home) => (kinds.get(String(home.id)) ?? "mercbot") === "mercbot");
    if (onMercbot.length === 0) return;
    if (!(await store.available())) {
      throw new FilesError(503, "Your homes' files can't be removed right now, so your account wasn't deleted. Try again in a few minutes.", {
        code: "files_unavailable"
      });
    }
    if (event.type !== "account.deleting") return;
    for (const home of onMercbot) await store.removeOwnFolder(String(home.id));
  }
  return Object.freeze({
    id: "mercbot.files.account-deleting",
    matches,
    handle
  });
}
