import fs from "node:fs/promises";
import path from "node:path";

/**
 * A bot's working folder in a chat (D-184), by its chat_bots id: its in-between files, kept from one command to the
 * next and across a goal's rounds, on Mercbot's own shared volume outside every chat's folders, never shown as files.
 * Its commands see it at /work; it's emptied when the bot's job ends (`clear`), and swept once untouched for days. Made
 * from the file store's own parts (fileStore.js): its files folder `base`, the `bucket` when there is one, and how it
 * pulls and pushes a folder of its own.
 * @param {object} store
 * @param {string} store.base
 * @param {{ tree?: object } | null} store.bucket
 * @param {() => Promise<boolean>} store.available
 * @param {(rel: string) => Promise<string>} store.bucketFolder
 * @param {(rel: string) => Promise<void>} store.pushFolder
 */
export function createWorkFolders({ base, bucket, available, bucketFolder, pushFolder }) {
  // A bot's folder is named by its chat_bots id alone: nothing else is ever pulled, pushed, emptied or listed.
  const SEAT = /^\d+$/u;
  const relOf = (chatBotId) => {
    if (!SEAT.test(String(chatBotId))) throw new Error("A bot's working folder needs its chat_bots id.");
    return `work/${chatBotId}`;
  };

  /** The bot's working folder here, pulled from the bucket first. */
  const folder = async (chatBotId) => bucketFolder(relOf(chatBotId));

  /** Sends what a bot's commands wrote in its working folder here to the bucket, for its next command on any server. */
  const settle = async (chatBotId) => pushFolder(relOf(chatBotId));

  /** Empties a bot's working folder everywhere, keeping the folder itself, which a computer's session may have mounted. */
  async function clear(chatBotId) {
    const rel = relOf(chatBotId);
    if (bucket?.tree) return bucket.tree.removeTree(rel, { keepFolder: true });
    const dir = path.join(base, rel);
    for (const name of await fs.readdir(dir).catch(() => [])) await fs.rm(path.join(dir, name), { recursive: true, force: true });
  }

  /** Every bot's working folder that holds anything: `{ chatBotId, modified }`, its newest change in ms. */
  async function list() {
    const newest = new Map();
    const seen = (chatBotId, modified) => newest.set(chatBotId, Math.max(newest.get(chatBotId) ?? 0, modified));
    if (bucket?.tree) {
      if (!await available()) return [];
      for (const entry of await bucket.tree.entries("work")) {
        const [, chatBotId] = entry.path.split("/");
        if (!entry.dir && chatBotId) seen(chatBotId, entry.modified);
      }
    } else {
      const root = path.join(base, "work");
      for (const chatBotId of await fs.readdir(root).catch(() => [])) {
        const walk = async (dir) => {
          for (const item of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
            const full = path.join(dir, item.name);
            if (item.isDirectory()) await walk(full);
            else seen(chatBotId, (await fs.lstat(full).catch(() => null))?.mtimeMs ?? 0);
          }
        };
        await walk(path.join(root, chatBotId));
      }
    }
    // Anything there not named by a chat_bots id is never emptied by name, nor stops the sweep.
    return [...newest].filter(([chatBotId]) => SEAT.test(chatBotId)).map(([chatBotId, modified]) => ({ chatBotId, modified }));
  }

  return Object.freeze({
    folder,
    settle,
    clear,
    list
  });
}
