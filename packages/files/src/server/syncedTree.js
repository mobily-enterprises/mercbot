import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { openFolderIn } from "./fileStore.js";

// A folder on this server kept as a working copy of remote storage (D-91): the files bucket, or a home's own WebDAV or
// Google Drive storage through rclone. Everything that works on files (the routes, the bots' sandboxes, the office
// apps, the desktop) keeps working on real folders here; what's in them comes from the remote (`pull`) and goes back
// to it (`push`). The remote is the truth that every server shares (D-15, D-19):
// - `pull(prefix)` brings a folder up to date before it's read: what changed or appeared remotely is fetched, what went
//   remotely goes here. A change made here that isn't pushed yet is kept, and wins when it's pushed.
// - `push(prefix)` sends what changed here since it was last pulled or pushed: new and changed files, new folders, and
//   files and folders removed here.
// What this server last saw of each path (`known`: its size and change time here, and the remote's version of it)
// tells a change made here from one made elsewhere. Pulls of a folder within PULL_FRESH_MS of the last are skipped,
// unless `fresh`, and a pull asked for while one runs waits for it. Pulls and pushes in one scope (a path's first two
// parts: a home, a computer, a conversation's runs) run one at a time. Links aren't kept remotely: a link a bot made
// stays on the server that made it. Each file is fetched into this tree's own temporary folder, then moved into place,
// so nothing reads a half-fetched file.
export const PULL_FRESH_MS = 1000;
const TRANSFERS = 8;
const TEMPORARY = ".mbsync";
/** A file of the tree opened to be read: never through a link at its name, never waiting on a pipe swapped in. */
const READ_HERE = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

/**
 * @typedef {{ path: string, dir?: boolean, size?: number, version?: string, modified?: number }} RemoteEntry
 * @typedef {object} Remote
 * @property {(prefix: string, how?: { shallow?: boolean }) => Promise<RemoteEntry[]>} list everything under a folder (its
 *   own entry included, if the remote keeps folders), every level; with `shallow` it may answer only what's straight in
 *   the folder and its sub-folders by name (the files bucket does, in requests that follow those alone)
 * @property {(remotePath: string, file: string) => Promise<string | null>} download fetches a file, answering its
 *   version, or null when it's gone
 * @property {(file: string, remotePath: string) => Promise<string>} upload sends a file, answering its new version: `file`
 *   is a path to the file as this server opened it (/proc/<pid>/fd/<n>), which leads to that open file alone
 * @property {(remotePath: string) => Promise<void>} remove removes a file (one already gone is fine)
 * @property {(remotePath: string) => Promise<void>} makeDir
 * @property {(remotePath: string) => Promise<void>} removeDir removes an empty folder (one already gone is fine)
 * @property {(files: string[], dirs: string[]) => Promise<void>} [removeMany] removes files, then folders (deepest first),
 *   in as few requests as it can (the files bucket: a request per 1,000), each one already gone fine
 */

/** Runs `work` on each item, at most `limit` at once; answers the first error after all have run. */
async function eachAtMost(items, limit, work) {
  const errors = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      await work(item).catch((error) => errors.push(error));
    }
  }));
  if (errors.length) throw errors[0];
}

const inside = (rel, prefix) => prefix === "" || rel === prefix || rel.startsWith(`${prefix}/`);
const depth = (rel) => rel.split("/").length;
/** A relative path that stays where it is put: some name, with no empty, "." or ".." parts, nothing absolute. */
export const plainPath = (rel) => Boolean(rel) && rel.split("/").every((part) => part && part !== "." && part !== "..");

/**
 * @param {object} options
 * @param {string} options.root the folder here
 * @param {Remote} options.remote
 * @param {() => number} [options.now]
 * @param {boolean} [options.oneScope] the whole tree is one scope (a home's own storage)
 * @param {string} [options.temporary] where files are fetched to before they're moved into place, on the tree's own
 *   disk: by default `.mbsync` in the tree, which nothing in it lists
 */
export function createSyncedTree({ root, remote, now = Date.now, oneScope = false, temporary = path.join(root, TEMPORARY) }) {
  const known = new Map();
  const scopes = new Map();
  const pulls = new Map();
  const scopeOf = (rel) => (oneScope ? "" : rel.split("/").slice(0, 2).join("/"));
  const local = (rel) => path.join(root, ...rel.split("/").filter(Boolean));

  /** Runs `work` once nothing else runs in `rel`'s scope. */
  function exclusive(rel, work) {
    const scope = scopeOf(rel);
    const before = scopes.get(scope) ?? Promise.resolve();
    const run = before.then(work, work);
    const settled = run.catch(() => {});
    scopes.set(scope, settled);
    settled.then(() => {
      if (scopes.get(scope) === settled) scopes.delete(scope);
    });
    return run;
  }

  const changedHere = (entry, stat) => !entry || entry.dir || entry.size !== stat.size || entry.mtimeMs !== stat.mtimeMs;

  /**
   * Whether the tree path `rel` is here in the tree itself, through no link: a link a bot's command made in the working
   * copy (`ln -s ../../2/shared away`) leads on this server wherever its text says, so a file or folder the remote holds
   * under it is never fetched, made or removed through it, into another home's folders.
   */
  async function linkFree(rel) {
    let at = root;
    for (const part of rel.split("/").filter(Boolean)) {
      at = path.join(at, part);
      const stat = await fs.lstat(at).catch(() => null);
      if (!stat) return true;
      if (stat.isSymbolicLink()) return false;
    }
    return true;
  }

  let realRoot = null;
  /**
   * `work` given the tree's folder `dir` opened (made when missing, with `make`) and checked to be that very folder of the
   * tree, through no link (openFolderIn): a bot's command can swap a folder for a link after linkFree looked. Nothing is
   * done, and null answered, when it isn't, or (not making it) when it isn't there any more.
   */
  async function inFolder(dir, work, { make = false } = {}) {
    realRoot ??= await fs.realpath(root).catch(() => root);
    const own = (at, asked) => at === path.join(realRoot, path.relative(root, asked));
    const folder = await openFolderIn(dir, own, { make }).catch((error) => {
      if (error?.code === "files_path_outside") return null;
      if (!make && (error?.code === "ENOENT" || error?.code === "ENOTDIR")) return null;
      throw error;
    });
    if (!folder) return null;
    try {
      return await work(folder);
    } finally {
      await folder.close();
    }
  }

  async function fetchInto(entry, file) {
    await fs.mkdir(temporary, { recursive: true });
    const temp = path.join(temporary, randomBytes(8).toString("hex"));
    try {
      const version = await remote.download(entry.path, temp);
      if (version === null) return null;
      if (entry.modified) await fs.utimes(temp, new Date(entry.modified), new Date(entry.modified));
      // Moved into its folder as opened and checked (inFolder), never through a link swapped in since it was looked at.
      const into = (folder) => fs.rename(temp, folder.entry(path.basename(file))).then(() => true);
      const moved = await inFolder(path.dirname(file), into, { make: true });
      return moved ? version || entry.version : null;
    } finally {
      await fs.rm(temp, { force: true });
    }
  }

  async function pullNow(prefix, shallow) {
    // Shallow: only what's straight in the folder (a computer's saved browser, not its screenshots).
    const level = (rel) => !shallow || !rel.slice(prefix ? prefix.length + 1 : 0).includes("/");
    const listed = await remote.list(prefix, { shallow });
    const entries = listed.filter((entry) => plainPath(entry.path) && inside(entry.path, prefix) && level(entry.path));
    const seen = new Set(entries.map((entry) => entry.path));
    for (const entry of entries.filter((each) => each.dir)) {
      if (!(await linkFree(entry.path)) || !(await inFolder(local(entry.path), () => true, { make: true }))) continue;
      if (!known.has(entry.path)) known.set(entry.path, { dir: true });
    }
    await eachAtMost(entries.filter((each) => !each.dir), TRANSFERS, async (entry) => {
      const before = known.get(entry.path);
      if (before && !before.dir && before.version === entry.version) return;
      if (!(await linkFree(entry.path))) return;
      const file = local(entry.path);
      const stat = await fs.lstat(file).catch(() => null);
      // A folder or a link where the remote has a file, or a change made here not pushed yet: this server's wins.
      if (stat && (!stat.isFile() || changedHere(before, stat))) return;
      const version = await fetchInto(entry, file);
      if (version === null) return;
      const after = await fs.stat(file);
      known.set(entry.path, { size: after.size, mtimeMs: after.mtimeMs, version });
    });
    // What this server saw that the remote no longer has went elsewhere: it goes here too, deepest first, unless it was
    // changed here since (then it's sent again).
    const gone = [...known.keys()].filter((rel) => inside(rel, prefix) && level(rel) && !seen.has(rel)).sort((a, b) => depth(b) - depth(a));
    for (const rel of gone) {
      const entry = known.get(rel);
      known.delete(rel);
      const stat = await fs.lstat(local(rel)).catch(() => null);
      if (!stat || !(await linkFree(rel))) continue;
      // Through its folder as opened and checked (inFolder), never through a link swapped in since it was looked at.
      const name = path.basename(local(rel));
      const removed = (work) => inFolder(path.dirname(local(rel)), (folder) => work(folder.entry(name)));
      if (entry.dir) await removed((at) => fs.rmdir(at)).catch(() => {});
      else if (stat.isFile() && !changedHere(entry, stat)) await removed((at) => fs.rm(at, { force: true }));
    }
  }

  /**
   * Brings the folder `prefix` (a path inside the tree, such as "homes/4/shared") up to date with the remote.
   * @param {string} prefix
   * @param {{ fresh?: boolean, shallow?: boolean }} [how] `fresh`: pull even if it was pulled a moment ago; `shallow`:
   *   only the files straight in the folder
   */
  function pull(prefix, { fresh = false, shallow = false } = {}) {
    // A pull's key is its depth, then its folder (forget reads the folder back from it).
    const key = `${shallow ? "1" : "0"}${prefix}`;
    const state = pulls.get(key) ?? { at: -Infinity, running: null, queued: null };
    pulls.set(key, state);
    if (state.running) {
      if (!fresh) return state.running;
      state.queued ??= state.running.catch(() => {}).then(() => {
        state.queued = null;
        return start();
      });
      return state.queued;
    }
    if (!fresh && now() - state.at < PULL_FRESH_MS) return Promise.resolve();
    return start();

    function start() {
      const startedAt = now();
      state.running = exclusive(prefix, () => pullNow(prefix, shallow)).then(() => {
        state.at = startedAt;
      }).finally(() => {
        state.running = null;
      });
      return state.running;
    }
  }

  /** Every folder and file under the tree path `rel` here, as tree paths, links and the temporary folder left out. */
  async function walk(rel, found) {
    const entries = await fs.readdir(local(rel), { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!rel && path.join(root, entry.name) === temporary) continue;
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        found.dirs.push(child);
        await walk(child, found);
      } else if (entry.isFile()) {
        found.files.push(child);
      }
    }
    return found;
  }

  async function pushNow(prefix) {
    const top = await fs.lstat(local(prefix)).catch(() => null);
    const found = top?.isDirectory()
      ? await walk(prefix, { dirs: prefix ? [prefix] : [], files: [] })
      : { dirs: [], files: top?.isFile() ? [prefix] : [] };
    const here = new Set([...found.dirs, ...found.files]);
    for (const rel of found.dirs) {
      const entry = known.get(rel);
      if (entry?.dir) continue;
      if (entry) await remote.remove(rel);
      await remote.makeDir(rel);
      known.set(rel, { dir: true });
    }
    // Each file is sent as opened in its folder opened and checked (inFolder), never by its path: a bot's command can swap
    // a folder on the way for a link once the walk looked, and what the link leads to (the server's own files, another
    // home's) would be sent to this home's storage.
    await eachAtMost(found.files, TRANSFERS, (rel) => inFolder(path.dirname(local(rel)), async (folder) => {
      const handle = await fs.open(folder.entry(path.basename(local(rel))), READ_HERE).catch((error) => {
        if (["ENOENT", "ELOOP", "ENOTDIR"].includes(error?.code)) return null;
        throw error;
      });
      if (!handle) return;
      try {
        const stat = await handle.stat();
        if (!stat.isFile()) return;
        const entry = known.get(rel);
        if (!changedHere(entry, stat)) return;
        if (entry?.dir) await remote.removeDir(rel);
        const version = await remote.upload(`/proc/${process.pid}/fd/${handle.fd}`, rel);
        // What was sent is what was looked at before it was read: a change made while it went is sent next time.
        known.set(rel, { size: stat.size, mtimeMs: stat.mtimeMs, version });
      } finally {
        await handle.close();
      }
    }));
    const gone = [...known.keys()].filter((rel) => inside(rel, prefix) && !here.has(rel)).sort((a, b) => depth(b) - depth(a));
    for (const rel of gone) {
      const entry = known.get(rel);
      if (entry.dir) await remote.removeDir(rel);
      else await remote.remove(rel);
      known.delete(rel);
    }
  }

  /** Sends what changed here in the folder `prefix` to the remote. */
  function push(prefix) {
    return exclusive(prefix, () => pushNow(prefix));
  }

  /**
   * Pushes every scope that holds anything here or held something this server saw (so what was removed here goes
   * remotely too): each folder or file one level inside a top folder, such as "homes/4" or "usage-archive/daily".
   * Answers the failures, one per scope.
   */
  async function pushAll() {
    const found = new Set([...known.keys()].filter((rel) => rel.includes("/")).map(scopeOf));
    for (const top of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
      if (!top.isDirectory() || top.name.startsWith(".")) continue;
      for (const entry of await fs.readdir(local(top.name), { withFileTypes: true }).catch(() => [])) {
        if (entry.isDirectory() || entry.isFile()) found.add(`${top.name}/${entry.name}`);
      }
    }
    const failures = [];
    for (const scope of found) await push(scope).catch((error) => failures.push({ scope, error }));
    return failures;
  }

  /**
   * Removes the folder `prefix` and everything in it, remotely and here, whatever this server has seen of it: what
   * a conversation, a computer or a home's storage leaves behind. `keepFolder` keeps the folder here, emptied, for a
   * sandbox that has it mounted (a bot's working folder, D-184).
   */
  function removeTree(prefix, { keepFolder = false } = {}) {
    return exclusive(prefix, async () => {
      const entries = (await remote.list(prefix)).filter((entry) => plainPath(entry.path) && inside(entry.path, prefix));
      const files = entries.filter((entry) => !entry.dir).map((entry) => entry.path);
      const dirs = entries.filter((each) => each.dir).map((entry) => entry.path).sort((a, b) => depth(b) - depth(a));
      if (remote.removeMany) {
        if (files.length || dirs.length) await remote.removeMany(files, dirs);
      } else {
        await eachAtMost(files, TRANSFERS, (file) => remote.remove(file));
        for (const dir of dirs) await remote.removeDir(dir);
      }
      for (const rel of [...known.keys()]) if (inside(rel, prefix)) known.delete(rel);
      if (!keepFolder) return fs.rm(local(prefix), { recursive: true, force: true });
      for (const name of await fs.readdir(local(prefix)).catch(() => [])) {
        await fs.rm(path.join(local(prefix), name), { recursive: true, force: true });
      }
    });
  }

  /**
   * The names of the folders and files straight under `prefix` remotely, such as every computer's in "rooms": asked
   * `shallow`, so a remote that can answers in requests that follow them, not everything in them.
   */
  async function children(prefix) {
    const names = new Set();
    for (const entry of await remote.list(prefix, { shallow: true })) {
      if (!plainPath(entry.path) || !entry.path.startsWith(`${prefix}/`)) continue;
      names.add(entry.path.slice(prefix.length + 1).split("/")[0]);
    }
    return [...names];
  }

  /**
   * One file here, fetched alone when this server doesn't have it yet (a screenshot another server took), or null when
   * the remote hasn't it either.
   */
  function fetch(rel) {
    if (!plainPath(rel)) return Promise.resolve(null);
    return exclusive(rel, async () => {
      const file = local(rel);
      if (!(await linkFree(rel))) return null;
      if ((await fs.lstat(file).catch(() => null))?.isFile()) return file;
      const version = await fetchInto({ path: rel }, file);
      if (version === null) return null;
      const stat = await fs.stat(file);
      known.set(rel, { size: stat.size, mtimeMs: stat.mtimeMs, version });
      return file;
    });
  }

  /** What the remote holds under the folder `prefix`, every level: `{ path, dir, size, modified }`. */
  async function entries(prefix) {
    return (await remote.list(prefix)).filter((entry) => plainPath(entry.path) && inside(entry.path, prefix) && entry.path !== prefix);
  }

  /** Removes one file, remotely and here. */
  function removeFile(rel) {
    return exclusive(rel, async () => {
      await remote.remove(rel);
      known.delete(rel);
      await fs.rm(local(rel), { force: true });
    });
  }

  /**
   * Removes files, remotely and here: in as few requests as the remote takes (its removeMany: the files bucket's sends a
   * request per 1,000), so removing many old files costs what removing a few does; each one's copy here goes in its own
   * scope's turn, as removeFile's does.
   * @param {string[]} rels
   */
  async function removeFiles(rels) {
    if (!rels.length) return;
    if (remote.removeMany) await remote.removeMany(rels, []);
    else await eachAtMost(rels, TRANSFERS, (rel) => remote.remove(rel));
    await Promise.all(rels.map((rel) => exclusive(rel, async () => {
      known.delete(rel);
      await fs.rm(local(rel), { force: true });
    })));
  }

  /** Forgets what this server saw under `prefix`, without touching the remote: its copy here goes too. */
  function forget(prefix) {
    return exclusive(prefix, async () => {
      for (const rel of [...known.keys()]) if (inside(rel, prefix)) known.delete(rel);
      for (const rel of [...pulls.keys()]) if (inside(rel.slice(1), prefix)) pulls.delete(rel);
      await fs.rm(local(prefix), { recursive: true, force: true });
    });
  }

  return Object.freeze({
    root,
    pull,
    push,
    pushAll,
    fetch,
    removeTree,
    removeFile,
    removeFiles,
    entries,
    children,
    forget,
    path: local
  });
}
