import fs from "node:fs/promises";
import path from "node:path";

const CHAT_ID = /^\d+$/u;

/**
 * The computers' folders on Mercbot's own shared volume (D-50): a chat's computer (D-197), by its chat's id, in
 * rooms/<chat id>: its screenshots and its saved browser, outside every chat's folders, never in the database or on a
 * server's own disk. Made from the file store's own parts (fileStore.js): its files folder `base`, the `bucket` when
 * there is one, and how it pulls and pushes a folder of its own.
 * @param {object} store
 * @param {string} store.base
 * @param {{ tree?: object } | null} store.bucket
 * @param {() => Promise<boolean>} store.available
 * @param {() => Error} store.unavailable the refusal while the volume isn't available
 * @param {(rel: string, how?: object) => Promise<string>} store.bucketFolder
 * @param {(rel: string) => Promise<void>} store.pushFolder
 */
export function createComputerFolders({ base, bucket, available, unavailable, bucketFolder, pushFolder }) {
  // Where they all are.
  const computersRoot = path.join(base, "rooms");
  /** A computer's folder in the bucket's tree, `rooms/<chat id>`; any other id is refused. */
  function computerRel(computerId) {
    if (!CHAT_ID.test(String(computerId ?? ""))) throw new Error(`A computer's folder needs its chat's id: got ${computerId}.`);
    return `rooms/${computerId}`;
  }

  // Only its own files are pulled: its screenshots are fetched one at a time (computerFile).
  const computerFolder = async (computerId, how) => bucketFolder(computerRel(computerId), { ...how, shallow: true });

  /** A file in a computer's folder (`name`, such as "screenshots/<file>"), by its path here, or null when there's none. */
  async function computerFile(computerId, name) {
    if (!await available()) throw unavailable();
    const rel = `${computerRel(computerId)}/${name}`;
    if (bucket?.tree) {
      return bucket.tree.fetch(rel).catch((error) => {
        console.warn(`Reading ${rel} from the files bucket failed: ${error?.message}`);
        throw unavailable();
      });
    }
    const file = path.join(base, ...rel.split("/"));
    return (await fs.lstat(file).catch(() => null))?.isFile() ? file : null;
  }

  /**
   * Sends a computer's files written or removed here (its screenshots, its saved browser) to the bucket: the one `name`
   * names ("screenshots/<file>"), alone, so sending it never looks again at every screenshot the computer took before;
   * without one, the whole folder.
   */
  async function settleComputer(computerId, name = "") {
    const rel = computerRel(computerId);
    const parts = String(name).split("/");
    if (name && !parts.every((part) => part && part !== "." && part !== "..")) throw new Error(`A computer's file has a plain name: got ${name}.`);
    return pushFolder(name ? `${rel}/${name}` : rel);
  }

  /** The chat ids whose computer has a folder, wherever they're kept. */
  async function computerIds() {
    if (!await available()) return [];
    if (bucket?.tree) return bucket.tree.children("rooms");
    return fs.readdir(computersRoot).catch(() => []);
  }

  /** Removes a computer's folder, wherever it's kept. */
  async function removeComputerFolder(computerId) {
    const rel = computerRel(computerId);
    if (bucket?.tree) return bucket.tree.removeTree(rel);
    await fs.rm(path.join(base, ...rel.split("/")), { recursive: true, force: true });
  }

  return Object.freeze({
    computerFolder,
    computerFile,
    computersRoot,
    settleComputer,
    computerIds,
    removeComputerFolder
  });
}
