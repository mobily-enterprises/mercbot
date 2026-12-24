import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { FilesError } from "./fileStore.js";

// The file store's copies (fileStore.js transfer, Copy to… and Move to…, D-120): a file or a whole folder copied one
// directory entry at a time, never read into memory whole, and a free name for what arrives.

// What's opened here is opened as it is: never through a link at its name, never waiting on a pipe.
const AS_IT_IS = fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK;

/**
 * `work` given a path to `at` opened (/proc/<pid>/fd/<n>), never through a link at its name (O_NOFOLLOW): a bot's command
 * may swap what's there for a link between a look and a copy. `folder` opens a folder; anything else must be a file.
 */
async function withOpened(at, work, { folder = false } = {}) {
  const handle = await fs.open(at, AS_IT_IS | (folder ? fsConstants.O_DIRECTORY : 0));
  try {
    if (!folder && !(await handle.stat()).isFile()) throw Object.assign(new Error(`${at} isn't a file`), { code: "ELOOP" });
    return await work(`/proc/${process.pid}/fd/${handle.fd}`);
  } finally {
    await handle.close();
  }
}

/** Copies a file to `to`, never over one already there, nor from where a link at its name leads. */
const copyFileOnce = (from, to) => withOpened(from, (opened) => fs.copyFile(opened, to, fsConstants.COPYFILE_EXCL));

/**
 * A free name for `name` in the real folder `dir`: the name itself, else "<stem> (2)<ext>", "(3)" and on, as uploads
 * name theirs.
 */
async function freeName(dir, name) {
  const { name: stem, ext } = path.parse(name);
  let free = name;
  for (let count = 2; await fs.lstat(path.join(dir, free)).then(() => true, () => false); count += 1) free = `${stem} (${count})${ext}`;
  return free;
}

/** What a copy does with a link it finds at a name, even one swapped in after it looked: leaves it out. */
const linkLeftOut = (error) => {
  if (error?.code !== "ELOOP") throw error;
};

/**
 * Copies a folder's files and sub-folders into `to` (made here), one directory entry at a time, so a large folder is
 * never read into memory whole. Links are left out: one could lead outside the place. Each folder is copied from and
 * into it as opened (withOpened), so no link swapped in on the way leads the copy elsewhere. `each` hears every file
 * copied, by its path inside the folder ("a/b.txt").
 */
async function copyTree(from, to, each, inner = "") {
  await withOpened(from, async (source) => {
    await fs.mkdir(to);
    await withOpened(to, async (target) => {
      for await (const entry of await fs.opendir(source)) {
        const at = inner ? `${inner}/${entry.name}` : entry.name;
        if (entry.isDirectory()) await copyTree(`${source}/${entry.name}`, `${target}/${entry.name}`, each, at).catch(linkLeftOut);
        else if (entry.isFile()) await copyFileOnce(`${source}/${entry.name}`, `${target}/${entry.name}`).then(() => each(at), linkLeftOut);
      }
    }, { folder: true });
  }, { folder: true });
}

/** A removal's answer when what it removes is already gone. */
const unlessGone = (error) => {
  if (error?.code !== "ENOENT") throw error;
};

/**
 * Removes the folder at `at` and everything in it, one directory entry at a time, each folder through itself as opened
 * (never through a link at its name, O_NOFOLLOW): a link, even one a bot's command swaps in for a folder meanwhile, is
 * removed itself, never what it leads to. What's already gone is left gone.
 */
async function removeTree(at) {
  let handle;
  try {
    handle = await fs.open(at, AS_IT_IS | fsConstants.O_DIRECTORY);
  } catch (error) {
    // A link or a file where the folder was: only the name goes.
    if (error?.code !== "ELOOP" && error?.code !== "ENOTDIR") return unlessGone(error);
    return fs.unlink(at).catch(unlessGone);
  }
  try {
    const opened = `/proc/${process.pid}/fd/${handle.fd}`;
    for await (const entry of await fs.opendir(opened)) {
      if (entry.isDirectory()) await removeTree(`${opened}/${entry.name}`);
      else await fs.unlink(`${opened}/${entry.name}`).catch(unlessGone);
    }
  } finally {
    await handle.close();
  }
  await fs.rmdir(at).catch(unlessGone);
}

/** Every file under a folder, by its path inside it, one directory entry at a time; links left out. */
export async function eachFile(dir, each, inner = "") {
  for await (const entry of await fs.opendir(dir)) {
    const at = inner ? `${inner}/${entry.name}` : entry.name;
    if (entry.isDirectory()) await eachFile(path.join(dir, entry.name), each, at);
    else if (entry.isFile()) await each(at);
  }
}

/**
 * Moves (`move`) or copies `from` to `to`, each a path in a folder opened (/proc/<pid>/fd/<n>/<name>): a folder whole,
 * or a file. `heard` hears each file `to` got, by its path inside it ("" for a single file).
 */
async function carry({ from, to, isFolder, move, heard }) {
  if (move) {
    try {
      await fs.rename(from, to);
    } catch (error) {
      // Folders on different disks (a home's own storage mounted beside Mercbot's) are copied, then removed.
      if (error?.code !== "EXDEV") throw error;
      if (isFolder) {
        await copyTree(from, to, async () => {});
        await removeTree(from);
      } else {
        await copyFileOnce(from, to);
        await fs.rm(from, { force: true });
      }
    }
    if (isFolder) await eachFile(to, heard);
    else await heard("");
  } else if (isFolder) {
    await copyTree(from, to, heard);
  } else {
    await copyFileOnce(from, to);
    await heard("");
  }
}

/**
 * The store's transfer (fileStore.js), on its own place reads and writes: `prepare`, `existingEntry`, `existingFolder`,
 * `makeFolder`, and `openFolder` and `foundFolder`, which open the folders it changes and check them (openFolderIn).
 * @param {{ prepare: Function, existingEntry: Function, existingFolder: Function, makeFolder: Function, openFolder: Function, foundFolder: Function }} store
 */
export function placeTransfer({ prepare, existingEntry, existingFolder, makeFolder, openFolder, foundFolder }) {
  /**
   * Copies or moves (`move`) a file or a whole folder from one place to a folder of another (or the same) place, both of
   * the same home: Copy to… and Move to… (fileTransfer.js). The source must be there (404); a folder that isn't is made; a name
   * taken there gets " (2)", " (3)" before its extension. Moving into the folder it's already in, or a folder into
   * itself or one of its own folders, is refused (409 files_transfer_same); so is copying a folder into itself. Both
   * places write, so it's refused while the home's files are moved to other storage (D-80). `each` hears every file
   * the destination got, by its path inside what was copied or moved ("" for a single file), with the destination's
   * own path. Answers the destination's path and whether it's a folder. Both sides are reached through their folders
   * opened and checked, so a link a bot's command swaps in after the checks never leads it elsewhere.
   * @param {{ from: { place: object, path: string }, to: { place: object, folder: string }, move?: boolean, each?: (inner: string, landed: string) => Promise<void> }} transfer
   */
  return async function transfer({ from, to, move = false, each = async () => {} }) {
    await prepare(to.place);
    if (move) await prepare(from.place);
    const source = await existingEntry(from.place, from.path, { folder: true, reading: !move });
    const folder = path.posix.normalize(String(to.folder || "").trim()).replace(/(?<=.)\/+$/u, "");
    // A folder that isn't there yet is made, as New folder makes one: "Add from files…" copies into Uploads.
    const target = await existingFolder(to.place, folder).catch(async (error) => {
      if (error?.code !== "files_file_gone") throw error;
      await makeFolder(to.place, folder);
      return existingFolder(to.place, folder);
    });
    if (!(await fs.lstat(target.real)).isDirectory()) throw new FilesError(400, "That's a file, not a folder.", { code: "files_not_folder" });
    const isFolder = source.stat.isDirectory();
    const same = () => new FilesError(409, "That's where it already is.", { code: "files_transfer_same" });
    if (move && path.dirname(source.real) === target.real) throw same();
    if (isFolder && (target.real + path.sep).startsWith(source.real + path.sep)) throw same();
    // Both sides through their folders opened and checked (fileStore.js openFolderIn), never a path a link can lead.
    const into = await openFolder(to.place, target.virtualPath);
    try {
      const name = await freeName(into.at, path.posix.basename(path.posix.normalize(String(from.path))));
      const landed = `${target.virtualPath}/${name}`;
      const outOf = await foundFolder(source, { reading: !move });
      try {
        const heard = (inner) => each(inner, landed);
        await carry({ from: outOf.entry(path.basename(source.real)), to: into.entry(name), isFolder, move, heard });
      } finally {
        await outOf.close();
      }
      return { path: landed, folder: isFolder };
    } finally {
      await into.close();
    }
  };
}
