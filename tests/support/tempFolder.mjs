// A folder of a test's own under the system's temporary folder, removed once the test ends, and a home's files kept in
// one, as a home without storage of its own has them.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createFileStore } from "../../packages/files/src/server/fileStore.js";

/**
 * A new empty folder named from `prefix`, removed with everything in it by `owner`'s after (a test's context, or a
 * cleanupStack, so it goes in that order).
 * @param {{ after: (work: () => unknown) => void }} owner
 * @param {string} prefix
 */
export async function tempFolder(owner, prefix) {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  owner.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

/**
 * The file store with every home's files in `dir`: no home has storage of its own, and nothing settles or explains.
 * @param {string} dir
 */
export function fileStoreIn(dir) {
  return createFileStore({ root: "", fallback: dir, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
}
