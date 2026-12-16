import fs from "node:fs/promises";

/**
 * A bot's command swapping `folder` for a link to `outside` the moment the server's call of `method` (of node:fs/promises:
 * "realpath", "lstat", "readlink") on a path ending in `ending` has answered, once (after the `nth` such call): whatever
 * the server then does by a path it checked is led there, unless it acts through what it opened and checked
 * (fileStore.js openFolderIn).
 * @param {{ mock: { method: Function } }} context a test's
 * @param {string} method
 * @param {string} ending
 * @param {{ folder: string, outside: string, nth?: number }} swap
 */
export function swapAfter(context, method, ending, { folder, outside, nth = 1 }) {
  const original = fs[method];
  const { rename, symlink } = fs;
  let seen = 0;
  context.mock.method(fs, method, async (wanted, ...rest) => {
    try {
      return await original(wanted, ...rest);
    } finally {
      if (String(wanted).endsWith(ending) && (seen += 1) === nth) {
        await rename(folder, `${folder}-was`);
        await symlink(outside, folder);
      }
    }
  });
}
