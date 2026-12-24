import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { listInWords } from "@local/account/list-in-words";
import { placeTransfer } from "./fileCopies.js";
import { createComputerFolders } from "./computerFolders.js";
import { createRecordFileStore } from "./recordFileStore.js";
import { createWorkFolders } from "./workFolders.js";

// Where bots' files live (D-20, D-21, D-47, D-112). Files belong to a home, in three kinds of folder:
//   <root>/homes/<homeId>/chats/<chatId>/    /files/chat: one chat's, for whoever can open it (R6)
//   <root>/homes/<homeId>/bots/<botId>/everyone/   /files/bot: one bot's, for everyone in the home (Knowledge, pages)
//   <root>/homes/<homeId>/shared/            /files/shared: the whole home's
// A bot names them by those paths, the same ones it sees in its sandboxes, so nothing it writes or reads ever names a
// real path on the server. Every call takes a place:
//   { homeId, chatId, chatKind, botId? }: a chat's files, with its bot's when a bot works there (placeFor);
//   { homeId, botId }: a bot's own folder and the home's (botPlace);
//   { homeId, home: true }: the home's own folder alone (homePlace).
// What a bot makes in a chat belongs to that chat (D13): in a private chat, whose people are fewer than the home's,
// /files/bot and /files/shared only read, in the store and in every sandbox, unless the place is widened (`widened`):
// a person's own action, or the card a person taps, never the bot alone. Work another bot asked for (D-46) only reads
// /files/chat and /files/shared, as its commands do (D-47, D-112 amended 2026-12-12): its place is `asked`.
export const CHAT = "/files/chat";
export const BOT = "/files/bot";
export const SHARED = "/files/shared";
/**
 * The home's Database files (D-130): the files and pictures records hold, at `tables/<table>/<record>/<field>/<name>`.
 * Whoever may read a record reads and copies its files (D-130 amended 2026-12-23: the apps' data gate is asked, through
 * `useDatabaseReads`, as each place's reader); nobody moves, renames, deletes or writes them by hand, so a record's link
 * never breaks: only the table records' own writes put files here (writeRecordFile, removeRecordFile).
 */
export const DB = "/files/db";
// A widened place: only `widened` sets it, so nothing a bot sends (and nothing stored as JSON) can be one.
const WIDE = Symbol("mercbot.files.widened");
// A place of work another bot asked for: only `asked` sets it, on the place a turn is given.
const ASKED = Symbol("mercbot.files.asked");
// The folders work another bot asked for only reads: the chat's and the home's, as its commands do (commandTools.js).
const ASKED_READS = Object.freeze(["chat", "shared"]);
// Who reads a place's Database files (databaseReads.js): only `readsAs` sets it, a function answering the data gate's ctx
// for the person or bot reading; GATED marks the apps' own reads, which their gate checked already (`gateChecked`). A
// place without one reads only the tables everyone in the home reads.
const READER = Symbol("mercbot.files.reader");
const GATED = Symbol("mercbot.files.gated");
const readerOf = (place) => (typeof place?.[READER] === "function" ? place[READER] : null);
/** The folders a found file was looked for in (entryAt), so opening it (openFoundIn) asks for them no more. */
const FOUND_IN = Symbol("mercbot.files.foundIn");
const MARKER = ".mercbot-files";
const LIST_LIMIT = 300;
// A folder's walk stops after this many entries, so one that holds something huge (an unpacked
// archive, a node_modules) doesn't make every listing, which runs on each bot turn and after each
// command, stat all of it; such a folder is listed as `partial`.
const WALK_LIMIT = 5000;
// A folder's files are looked at this many at a time: one after another, a turn's listing of
// thousands of files on the shared volume waited for each in turn.
const STAT_BATCH = 32;
// The folders at the volume's top that Mercbot keeps there: homes' files, command outputs, chats' computers' files,
// bots' working folders (workFolders.js), profile pictures and the usage archive (account retention.js). A private
// folder (privateFolder) is never one of them.
const STORE_FOLDERS = new Set(["homes", "runs", "rooms", "work", "profile-pictures", "usage-archive"]);
const PRIVATE_NAME = /^[a-z][a-z0-9-]{2,40}$/u;

export class FilesError extends AppError {
  /**
   * @param {number} status The HTTP status the route answers with.
   * @param {string} message The sentence the person sees.
   * @param {{ code: string, params?: object }} options The refusal's own code, and the values its sentence names.
   */
  constructor(status, message, options) {
    super(status, message, options);
    this.name = "FilesError";
  }
}

/**
 * The refusal for writing in a folder the place (its folders, `dirs`) may only read: a private chat's bot and home
 * folders (D13), which more people can open than its own, or, in work another bot asked for, the chat's and the home's.
 */
const onlyReads = (prefix, dirs) => {
  if (prefix === DB) return dbProtected();
  if (dirs.askedReads.includes(prefix.slice("/files/".length))) return askedOnlyReads(prefix);
  return new FilesError(
    403,
    `This is a private chat, so its bots only read ${prefix}: what they make stays in ${CHAT}. ` +
      "Putting it where more people can open it is for a person to do.",
    { code: "files_wider_needs_card", params: { folder: prefix } }
  );
};

/** The refusal for writing in /files/chat or /files/shared in work another bot asked for, which only reads them. */
const askedOnlyReads = (prefix) => new FilesError(
  403,
  `This is work another bot asked for, so you only read ${prefix}: nothing was changed there. Do the job without changing it, or say what's needed.`,
  { code: "files_asked_only_reads", params: { folder: prefix } }
);

/**
 * The same place, for work another bot asked for (D-46): it only reads /files/chat and /files/shared, as that work's
 * commands do (D-47, D-112 amended 2026-12-12), whatever writes (a file tool, a picture, an office app's sandbox), and
 * writes /files/bot as the chat allows. Server code only, like the store's `widened`.
 */
const asked = (place) => Object.freeze({ ...place, [ASKED]: true });

/**
 * The folders a place only reads (`readOnly`): Database files, wherever they're reached from (DB); a private chat's bot
 * and home folders unless it's widened (`narrowed`, D13); and the chat's and the home's in work another bot asked for
 * (`asked`), which `askedReads` names again, so the refusal says why.
 */
function onlyRead(place, narrowed) {
  const askedReads = place[ASKED] ? ASKED_READS : [];
  return { readOnly: [...new Set([...(narrowed ? ["bot", "shared"] : []), ...askedReads, "db"])], askedReads };
}

/** The refusal for changing Database files by hand. */
const dbProtected = () => new FilesError(
  403,
  "Database files belong to their table's records: copy one out instead of moving it.",
  { code: "files_db_protected" }
);

/** The refusal for a home's own storage that doesn't answer (WebDAV offline, a Drive that turned its key down). */
const notAnswering = () => new FilesError(503, "This home's storage isn't answering right now. Try again in a few minutes.", {
  code: "files_storage_not_answering"
});

/** The refusal for a path outside the place's folders, or a write whose links lead out of them. */
const outside = () => new FilesError(400, "That's not one of the bot's files.", { code: "files_path_outside" });

/** A place's folders (`folders`) as [prefix, real folder, name], each it has. */
const rootsOf = (dirs) => [[CHAT, dirs.chat, "chat"], [BOT, dirs.bot, "bot"], [SHARED, dirs.shared, "shared"], [DB, dirs.db, "db"]]
  .filter(([, dir]) => dir);

/**
 * A path with its links followed as far as they exist (what's past them is kept as given); null for a dangling link,
 * which a write would follow anywhere.
 */
async function linkFree(real) {
  const rest = [];
  for (let at = real; ; at = path.dirname(at)) {
    if (await fs.lstat(at).then(() => true, () => false)) {
      const canonical = await fs.realpath(at).catch(() => null);
      return canonical && path.join(canonical, ...rest.reverse());
    }
    if (path.dirname(at) === at) return null;
    rest.push(path.basename(at));
  }
}

/**
 * A write lands where its links lead: a bot's command can make a link (/files/shared/x → ../db), so a write is refused
 * unless the link-free path is in a folder the place may change: never Database files, nor a folder its private chat
 * only reads (D13, D-130).
 */
async function landsWritable(dirs, real) {
  const target = await linkFree(real);
  for (const [prefix, dir, name] of rootsOf(dirs)) {
    const root = await linkFree(dir);
    if (!target || !root || !target.startsWith(root + path.sep)) continue;
    if (dirs.readOnly.includes(name)) throw onlyReads(prefix, dirs);
    return;
  }
  throw outside();
}

/** fileStore's resolve, on a place's folders already found, without checking where a write's links lead. */
function realIn(dirs, virtualPath, { reading }) {
  const value = path.posix.normalize(String(virtualPath || "").trim());
  for (const [prefix, dir, name] of rootsOf(dirs)) {
    if (!value.startsWith(`${prefix}/`)) continue;
    const real = path.join(dir, value.slice(prefix.length + 1));
    if (!real.startsWith(dir + path.sep)) return null;
    if (!reading && dirs.readOnly.includes(name)) throw onlyReads(prefix, dirs);
    return real;
  }
  return null;
}

/** The refusal for a name already taken where something would go (`target`, its real path), naming it. */
const nameTaken = (target) => new FilesError(409, `There's already a file or folder called ${path.basename(target)} there. Choose another name.`, {
  code: "files_destination_taken",
  params: { name: path.basename(target) }
});
const fileGone = () => new FilesError(404, "That file isn't there any more.", { code: "files_file_gone" });
// A folder asked for by its path that isn't there: the same code, which callers branch on, in a folder's own words.
const folderGone = () => new FilesError(404, "That folder isn't there any more.", { code: "files_file_gone" });
/** Throws `error`, or, when it's fileGone's, folderGone: for a folder asked for as one. */
const asFolderGone = (error) => {
  throw error instanceof FilesError && error.code === "files_file_gone" ? folderGone() : error;
};

/**
 * A file's text replaced with `text` only while it still holds `was`, as read before the change was worked out: false
 * when it changed meanwhile (a bot's save, another tick, on any server, D-15), so the caller reads it again; a file gone
 * meanwhile is a 404, never made again. The check and the write are one open of the file, so only a write landing in
 * the moment between them could still be lost.
 * @param {string} real the file's real path
 * @param {string} was its text as read
 * @param {string} text its new text
 */
export async function rewriteIfUnchanged(real, was, text) {
  const handle = await fs.open(real, "r+").catch(() => null);
  if (!handle) throw fileGone();
  try {
    if ((await handle.readFile("utf8")) !== was) return false;
    await handle.truncate(0);
    await handle.write(text, 0);
    return true;
  } finally {
    await handle.close();
  }
}

/** The place's folders by their link-free real paths, as [name, real folder, prefix], to tell where a link leads. */
const allowedOf = (dirs) => Promise.all(rootsOf(dirs).map(async ([at, dir, name]) => [name, await fs.realpath(dir).catch(() => dir), at]));

/** An entry that's there (`stat`), by its link-free real path and the folder it really is in, as existingEntry answers. */
async function entryAt(dirs, allowed, real, stat, { reading }) {
  const canonical = await fs.realpath(real);
  const within = allowed.find(([, dir]) => canonical.startsWith(dir + path.sep));
  if (!within) throw outside();
  // A change goes where the link leads, so a folder the place only reads refuses it there too (D13, D-130).
  if (!reading && dirs.readOnly.includes(within[0])) throw onlyReads(within[2], dirs);
  return { real: canonical, stat, folder: within[0], [FOUND_IN]: { dirs, allowed } };
}

/**
 * Whether a bot's whole output of a run (`<run>.log`, D-48) is kept, never reading it nor its folder's other outputs:
 * the file here, else, with the bucket, one list of the bot's outputs there (settleRuns sends one as its run ends).
 */
async function outputKept({ runsRoot, bucket, available }, chatBotId, name) {
  if (!/^\d+$/u.test(String(chatBotId)) || !/^\d+\.log$/u.test(String(name))) return false;
  if (!await available()) return false;
  if ((await fs.stat(path.join(runsRoot, String(chatBotId), name)).catch(() => null))?.isFile()) return true;
  if (!bucket?.tree) return false;
  return Boolean((await bucket.tree.children(`runs/${chatBotId}`).catch(() => null))?.includes(name));
}

/**
 * The bots' whole command outputs (D-48), wherever they're kept: in `runsRoot` here, else in the files bucket's tree.
 * `runOutputs()` lists them, `{ chatBotId, name, modified }` (ms); `removeRunOutput` removes one, and `removeRunOutputs`
 * many at once, from the bucket in as few requests as it takes (a request per 1,000), so the hourly sweep's cost
 * doesn't grow with the old outputs it finds.
 */
function runOutputsIn({ runsRoot, bucket, available }) {
  async function runOutputs() {
    if (bucket?.tree) {
      if (!await available()) return [];
      return (await bucket.tree.entries("runs")).filter((entry) => !entry.dir && entry.path.split("/").length === 3)
        .map((entry) => ({ chatBotId: entry.path.split("/")[1], name: entry.path.split("/")[2], modified: entry.modified }));
    }
    const found = [];
    for (const chatBotId of await fs.readdir(runsRoot).catch(() => [])) {
      for (const name of await fs.readdir(path.join(runsRoot, chatBotId)).catch(() => [])) {
        const stat = await fs.stat(path.join(runsRoot, chatBotId, name)).catch(() => null);
        if (stat?.isFile()) found.push({ chatBotId, name, modified: stat.mtimeMs });
      }
    }
    return found;
  }
  async function removeRunOutput(chatBotId, name) {
    if (bucket?.tree) return bucket.tree.removeFile(`runs/${chatBotId}/${name}`);
    await fs.rm(path.join(runsRoot, String(chatBotId), String(name)), { force: true });
    await fs.rmdir(path.join(runsRoot, String(chatBotId))).catch(() => {});
  }
  /** @param {{ chatBotId: string, name: string }[]} outputs runOutputs' */
  async function removeRunOutputs(outputs) {
    if (bucket?.tree) return bucket.tree.removeFiles(outputs.map(({ chatBotId, name }) => `runs/${chatBotId}/${name}`));
    for (const { chatBotId, name } of outputs) await removeRunOutput(chatBotId, name);
  }
  return { runOutputs, removeRunOutput, removeRunOutputs };
}

/**
 * existingFile for many paths of one place at once (the files a command saved, D-90): where the home keeps its files
 * is asked once, and they're pulled again at most once, when one isn't here. Answers, in the paths' order,
 * `{ path, file }` (as existingFile answers) or `{ path, error }` (as existingFile throws).
 * @param {(place: object, how: object) => Promise<{ dirs: object, synced: boolean, refresh: () => Promise<void> }>} foldersOf
 *   the store's place folders
 * @param {object} place
 * @param {string[]} virtualPaths
 * @returns {Promise<Array<{ path: string, file?: { real: string, stat: import("node:fs").Stats, folder: string }, error?: Error }>>}
 */
async function existingFilesIn(foldersOf, place, virtualPaths) {
  const { dirs, synced, refresh } = await foldersOf(place, { reading: true });
  const allowed = await allowedOf(dirs);
  const look = async (virtualPath) => {
    const real = realIn(dirs, virtualPath, { reading: true });
    return { path: virtualPath, real, stat: real ? await fs.lstat(real).catch(() => null) : null };
  };
  const looked = [];
  for (let start = 0; start < virtualPaths.length; start += STAT_BATCH) {
    looked.push(...(await Promise.all(virtualPaths.slice(start, start + STAT_BATCH).map(look))));
  }
  if (synced && looked.some((one) => one.real && !one.stat?.isFile())) {
    await refresh();
    for (const one of looked) if (one.real && !one.stat?.isFile()) one.stat = await fs.lstat(one.real).catch(() => null);
  }
  const answers = [];
  for (const one of looked) {
    try {
      if (!one.real) throw outside();
      if (!one.stat?.isFile()) throw fileGone();
      answers.push({ path: one.path, file: await entryAt(dirs, allowed, one.real, one.stat, { reading: true }) });
    } catch (error) {
      answers.push({ path: one.path, error });
    }
  }
  return answers;
}
/**
 * A file existingFile or existingFiles found, opened, and the file opened checked, not its path: a bot's command can
 * swap a folder on the way for a link between a check and an open, so the open file's own path (/proc/self/fd) must be
 * in the place's folders, and a place's folder it only reads refuses `writing` there too. Never waits on a pipe swapped
 * in. Answers the entry with `handle`, its `stat` as opened, and `real`, a path to that same open file
 * (/proc/<pid>/fd/<n>) for what needs a path; the caller closes `handle`.
 * @param {(place: object, how: object) => Promise<{ dirs: object }>} foldersOf the store's place folders
 * @param {object} place
 * @param {{ real: string }} file
 * @param {{ writing?: boolean }} [how]
 */
async function openFoundIn(foldersOf, place, file, { writing = false } = {}) {
  const { dirs, allowed } = file[FOUND_IN] ?? await foldersOf(place, { reading: !writing, pull: false })
    .then(async ({ dirs: asked }) => ({ dirs: asked, allowed: await allowedOf(asked) }));
  const handle = await fs.open(file.real, (writing ? constants.O_RDWR : constants.O_RDONLY) | constants.O_NONBLOCK);
  try {
    const at = await fs.readlink(`/proc/self/fd/${handle.fd}`);
    const stat = await handle.stat();
    const within = allowed.find(([, dir]) => at.startsWith(dir + path.sep));
    if (!within) throw outside();
    if (!stat.isFile()) throw fileGone();
    if (writing && dirs.readOnly.includes(within[0])) throw onlyReads(within[2], dirs);
    return { ...file, handle, stat, folder: within[0], real: `/proc/${process.pid}/fd/${handle.fd}` };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

/**
 * The bytes of a file existingFile or existingFiles found, read from it opened (openFound), or `bytes` null when it's
 * over `most` bytes (`size` then says how big): its size as opened is told before any of it is read, and never more
 * than one byte past `most` is read, however it grows meanwhile.
 */
async function readFoundIn(openFound, place, file, { most = Infinity } = {}) {
  const { handle, stat } = await openFound(place, file);
  try {
    if (stat.size > most) return { bytes: null, size: stat.size };
    const chunks = [];
    let size = 0;
    const end = Number.isFinite(most) ? most : undefined;
    for await (const chunk of handle.createReadStream({ start: 0, end, autoClose: false })) {
      chunks.push(chunk);
      size += chunk.length;
    }
    return { bytes: size > most ? null : Buffer.concat(chunks), size };
  } finally {
    await handle.close();
  }
}

const DIRECTORY = constants.O_RDONLY | constants.O_DIRECTORY;

/**
 * The folder `dir` opened, and the folder opened checked, not its path, as openFoundIn checks a file: a bot's command can
 * swap a folder on the way for a link between a check and a change, so `within(at, dir)` must answer true for the real
 * path of the folder opened (its /proc/self/fd link), else it's refused as outside the bot's files; it may throw a
 * refusal of its own. With `make`, the folders missing on the way are made one at a time, each in the one before it as
 * opened and checked. Answers `entry(name)`, a path to `name` in that same open folder (/proc/<pid>/fd/<n>/<name>), for
 * the removal, rename or write that acts there, and `close()`.
 * @param {string} dir
 * @param {(at: string, dir: string) => boolean | Promise<boolean>} within
 * @param {{ make?: boolean }} [how]
 */
export async function openFolderIn(dir, within, { make = false } = {}) {
  const handle = await fs.open(dir, DIRECTORY).catch(async (error) => {
    if (!make || error?.code !== "ENOENT" || path.dirname(dir) === dir) throw error;
    const parent = await openFolderIn(path.dirname(dir), within, { make });
    try {
      await fs.mkdir(parent.entry(path.basename(dir))).catch((taken) => {
        if (taken?.code !== "EEXIST") throw taken;
      });
      return await fs.open(parent.entry(path.basename(dir)), DIRECTORY);
    } finally {
      await parent.close();
    }
  });
  try {
    if (!(await within(await fs.readlink(`/proc/self/fd/${handle.fd}`), dir))) throw outside();
  } catch (error) {
    await handle.close();
    throw error;
  }
  const at = `/proc/${process.pid}/fd/${handle.fd}`;
  return { at, entry: (name) => `${at}/${name}`, close: () => handle.close() };
}

/**
 * openFolderIn's check for a place's folders (`dirs`, and `allowed` as allowedOf answers): in one of them, and, unless
 * only `reading`, one the place may change.
 */
const changeableIn = (dirs, allowed, { reading = false } = {}) => (at) => {
  const within = allowed.find(([, dir]) => at === dir || at.startsWith(dir + path.sep));
  if (within && !reading && dirs.readOnly.includes(within[0])) throw onlyReads(within[2], dirs);
  return Boolean(within);
};

/** A folder that went, or became a file, between a look and an open: the file it held is gone. */
const goneIfMissing = (error) => {
  throw error?.code === "ENOENT" || error?.code === "ENOTDIR" ? fileGone() : error;
};

/** The folder holding an entry existingEntry found, opened and checked (openFolderIn), to change it or only `reading`. */
function foundFolder(entry, { reading = false } = {}) {
  const { dirs, allowed } = entry[FOUND_IN];
  return openFolderIn(path.dirname(entry.real), changeableIn(dirs, allowed, { reading })).catch(goneIfMissing);
}

/**
 * Writes `data` (text, bytes or a stream) as `name` in a folder opened and checked (openFolderIn): a file there is opened
 * and the file opened checked (`within`, as the folder was) before it's emptied, and a new one is made only where nothing
 * is (O_EXCL), so no link at the name leads the write elsewhere either.
 */
async function writeAt(folder, name, data, within) {
  const at = folder.entry(name);
  const file = await fs.open(at, constants.O_WRONLY | constants.O_NONBLOCK).catch((error) => {
    if (error?.code !== "ENOENT") throw error;
    return fs.open(at, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o666);
  });
  try {
    if (!(await within(await fs.readlink(`/proc/self/fd/${file.fd}`))) || !(await file.stat()).isFile()) throw outside();
    await file.truncate(0);
    await file.writeFile(data);
  } finally {
    await file.close();
  }
}

/**
 * A folder of a place (its folders `dirs`) to change: one of its folders or one in them (`virtualFolder`), opened and
 * checked (openFolderIn), made when missing; null when the path isn't in the place's folders. Answers openFolderIn's,
 * with `write(name, data)` (writeAt); the caller closes it.
 */
async function openPlaceFolder(dirs, virtualFolder) {
  const value = path.posix.normalize(String(virtualFolder || "").trim()).replace(/(.)\/$/u, "$1");
  const real = rootsOf(dirs).find(([prefix]) => prefix === value)?.[1] ?? realIn(dirs, value, { reading: false });
  if (!real) return null;
  const changeable = changeableIn(dirs, await allowedOf(dirs));
  const folder = await openFolderIn(real, changeable, { make: true }).catch(goneIfMissing);
  return { ...folder, write: (name, data) => writeAt(folder, name, data, changeable) };
}

/**
 * Writes `data` at a path in a place's folders (`dirs`), through its folder opened and checked (openFolderIn, made when
 * missing), once its links are known to lead to a folder the place may change (landsWritable). Answers the path, or null
 * when it isn't in the place's folders.
 */
async function writeIn(dirs, virtualPath, data) {
  const real = realIn(dirs, virtualPath, { reading: false });
  if (!real) return null;
  await landsWritable(dirs, real);
  const changeable = changeableIn(dirs, await allowedOf(dirs));
  const folder = await openFolderIn(path.dirname(real), changeable, { make: true });
  try {
    await writeAt(folder, path.basename(real), data, changeable);
  } finally {
    await folder.close();
  }
  return virtualPath;
}

/** Deletes a file, or an empty folder, as existingEntry found it, through its folder opened and checked (foundFolder). */
async function removeFound(entry) {
  const folder = await foundFolder(entry);
  try {
    const at = folder.entry(path.basename(entry.real));
    if (!entry.stat.isDirectory()) return await fs.unlink(at);
    if ((await fs.readdir(at)).length) {
      throw new FilesError(409, "That folder isn't empty. Move or delete what's in it first.", { code: "files_folder_not_empty" });
    }
    await fs.rmdir(at);
  } finally {
    await folder.close();
  }
}

/**
 * Renames an entry existingEntry found to `target`, a real path in its place's folders, through both folders opened and
 * checked (openFolderIn), the target's made when missing, never over what's there.
 */
async function renameFound(source, target) {
  const { dirs, allowed } = source[FOUND_IN];
  const from = await foundFolder(source);
  try {
    const to = await openFolderIn(path.dirname(target), changeableIn(dirs, allowed), { make: true });
    try {
      if (await fs.lstat(to.entry(path.basename(target))).then(() => true, () => false)) throw nameTaken(target);
      await fs.rename(from.entry(path.basename(source.real)), to.entry(path.basename(target)));
    } finally {
      await to.close();
    }
  } finally {
    await from.close();
  }
}

/** `work` given an open file (openFoundIn's), which is closed once it's done. */
async function withOpened(file, work) {
  try {
    return await work(file);
  } finally {
    await file.handle.close();
  }
}

/** The folders a place has, in words: "/files/chat, /files/bot or /files/shared". */
function placeFolders(place) {
  const named = [...(place.chatId != null ? [CHAT] : []), ...(place.botId != null && !place.home ? [BOT] : []), SHARED];
  return listInWords(named, "or");
}

/** Newest first, then by path: files changed at one moment (an unpacked archive) come the same way on every read. */
const byNewest = (a, b) => b.modified.localeCompare(a.modified) || a.path.localeCompare(b.path);

/**
 * The bots' and homes' files on this server (see the file header).
 * @param {object} dependencies
 * @param {string} [dependencies.root] A folder the host shares between servers (MERCBOT_FILES_DIR), when there is one.
 * @param {string} dependencies.fallback The folder used without one: `<MERCBOT_DATA_DIR>/files` (filesFolder).
 * @param {{ kind: string, root: string, available?: () => Promise<boolean>, tree?: object | null }} [dependencies.volume]
 *   The files bucket (filesVolume.js, D-91): with one, `root` and `fallback` give way to its working copy here.
 * @param {(homeId: number | string, how: { reading: boolean }) => Promise<string | { dir: string, tree: object } | null>}
 *   dependencies.ownStorage The folder of the home's own storage when it connected one (D-26), with the synced tree
 *   that keeps it (remoteMounts.js), or null for Mercbot's; while the home's files are being moved (D-80) it refuses
 *   all but `reading`.
 * @param {(homeId: number | string) => Promise<void>} dependencies.settle Waits until saves there have arrived.
 * @param {(homeId: number | string) => Promise<void>} dependencies.explain Throws why the home's own storage
 *   didn't answer, when that's known (a Google Drive to sign in again, D-80).
 */
export function createFileStore({ root, fallback, volume = null, ownStorage, settle, explain }) {
  const bucket = volume?.kind === "bucket" ? volume : null;
  // Who may read which records' files (databaseReads.js), plugged in at start by the files feature; before it is, as in
  // a store made alone, Database files read as everything else does.
  let databaseReads = null;
  /** @param {{ readsOf: (homeId: string, reader: Function | null) => { check: Function, refusals: Function, hidden: Function } }} impl */
  const useDatabaseReads = (impl) => {
    databaseReads = impl;
  };
  const configured = Boolean(root) && !bucket;
  const base = path.resolve(bucket ? bucket.root : root || fallback);
  const unavailable = () => new FilesError(503, "Files aren't available on this server right now.", { code: "files_unavailable" });
  /** A folder of Mercbot's own, as a path inside the bucket's tree ("homes/4/shared"). */
  const inBucket = (dir) => path.relative(base, dir).split(path.sep).join("/");

  /**
   * The files bucket (D-91) is available once its key opened. Without a bucket, a configured folder
   * (MERCBOT_FILES_DIR) is one the host shares between servers and must be mounted; its marker
   * proves it, so a server whose mount is missing never writes files onto its own disk (D-19).
   * Without either, a single machine keeps them in its data folder's files/.
   */
  async function available() {
    if (bucket) return bucket.available();
    if (!configured) {
      await fs.mkdir(base, { recursive: true });
      return true;
    }
    return fs.access(path.join(base, MARKER)).then(() => true, () => false);
  }

  /**
   * Where a home's files are on this server: its own storage's folder (`own`, with the synced tree that keeps it) when
   * it connected one (D-26), else its folder on Mercbot's own storage, refused while that isn't available.
   */
  async function homeFolder(homeId, { reading }) {
    const given = await ownStorage(homeId, { reading });
    const own = typeof given === "string" ? { dir: given, tree: null } : given;
    if (!own && !(await available())) throw unavailable();
    return { own, home: own?.dir || path.join(base, "homes", String(homeId)) };
  }

  /**
   * The real folders of a place: `chat`, `bot` and `shared`, each null when the place has none, and `readOnly`, the
   * ones the place may only read (onlyRead: a private chat's bot and home folders, unless widened, D13). Only `reading` gets them
   * while the home's files are being moved to other storage (D-80): every other call is refused then, so whatever writes
   * is refused unless it says it only reads.
   */
  async function folders(place, how = {}) {
    return (await foldersOf(place, how)).dirs;
  }

  /**
   * folders, with what keeps them up to date: `refresh()` pulls them again from where they're kept, even if they were
   * pulled a moment ago, without asking again where the home keeps its files; `synced` says whether they're kept
   * elsewhere at all (D-91), so a file missing here may have come since they were last pulled.
   */
  async function foldersOf(place, { reading = false, fresh = false, pull = true } = {}) {
    const { homeId, chatId = null, botId = null, home: homeOnly = false } = place ?? {};
    const named = (id) => id != null && /^\d+$/u.test(String(id));
    const malformed = (id) => id != null && !named(id);
    if (!named(homeId) || (!homeOnly && !named(chatId) && !named(botId)) || malformed(chatId) || malformed(botId)) {
      throw new Error("A file place needs a home, and a chat, a bot or the home's own folder.");
    }
    const { own, home } = await homeFolder(homeId, { reading });
    const dirs = {
      chat: !homeOnly && chatId != null ? path.join(home, "chats", String(chatId)) : null,
      bot: !homeOnly && botId != null ? path.join(home, "bots", String(botId), "everyone") : null,
      shared: path.join(home, "shared"),
      db: path.join(home, "db"),
      ...onlyRead(place, narrow(place))
    };
    const roots = rootsOf(dirs).map(([, dir]) => dir);
    if (pull) await pullFolders(roots, own, homeId, { fresh });
    return {
      dirs,
      synced: Boolean(bucket || own?.tree),
      refresh: () => pullFolders(roots, own, homeId, { fresh: true }),
      // One folder of the place's (a real folder in it), alone: only what's straight in it (D-91).
      pullOne: (dir, how = {}) => pullFolders([dir], own, homeId, { ...how, shallow: true })
    };
  }

  /**
   * Whether a place's bot may only read /files/bot and /files/shared: a chat's that isn't public (a private chat, or one
   * whose kind wasn't given), unless it's widened (D13).
   */
  const narrow = (place) => place.chatId != null && place.chatKind !== "public" && !place[WIDE];

  /**
   * Brings the place's folders here up to date from where they're kept (D-91): the home's own storage, through its
   * synced tree, or the files bucket. A home's own storage that doesn't answer says why when that's known, as below.
   */
  async function pullFolders(dirs, own, homeId, { fresh = false, shallow = false }) {
    const tree = own ? own.tree : bucket?.tree;
    if (!tree) return;
    const relative = (dir) => (own ? path.relative(own.dir, dir).split(path.sep).join("/") : inBucket(dir));
    try {
      await Promise.all([...new Set(dirs.map(relative))].map((rel) => tree.pull(rel, { fresh, shallow })));
    } catch (error) {
      if (!own) {
        console.warn(`Reading files from the files bucket failed: ${error?.message}`);
        throw unavailable();
      }
      await explain(homeId);
      throw notAnswering();
    }
  }

  /** Sends what changed in the bucket's folder `rel` here; a failure is said and tried again by the volume's own push. */
  async function pushFolder(rel) {
    if (!bucket?.tree) return;
    await bucket.tree.push(rel).catch((error) => console.warn(`Sending ${rel} to the files bucket failed; it's sent again in a moment: ${error?.message}`));
  }

  /**
   * A folder of Mercbot's own in the bucket's tree, pulled here first (`fresh`: even if it was a moment ago; `shallow`:
   * only the files straight in it).
   */
  async function bucketFolder(rel, { fresh = false, shallow = false } = {}) {
    if (!await available()) throw unavailable();
    if (bucket?.tree) {
      await bucket.tree.pull(rel, { fresh, shallow }).catch((error) => {
        console.warn(`Reading ${rel} from the files bucket failed: ${error?.message}`);
        throw unavailable();
      });
    }
    const dir = path.join(base, ...rel.split("/"));
    await fs.mkdir(dir, { recursive: true });
    return dir;
  }

  /**
   * The place's folders, made when missing (empty folders, which a move of the home's files needn't carry); `reading`
   * gets them while the files are being moved (see folders).
   */
  async function prepare(place, { reading = false } = {}) {
    return madeHere(place, await folders(place, { reading }));
  }

  /** The place's folders made here when missing (prepare). */
  async function madeHere(place, dirs) {
    try {
      for (const [, dir] of rootsOf(dirs)) await fs.mkdir(dir, { recursive: true });
    } catch (error) {
      // A home's own storage that doesn't answer (rclone's I/O error, a mount that went away) says so, rather than
      // failing as an unknown error: WebDAV storage offline, or a Google Drive that turned its key down, which is then
      // renewed at once, so it says "Sign in again" if Google refused that (D-80).
      if (error?.code !== "EIO" && error?.code !== "ENOTCONN") throw error;
      await explain(place.homeId);
      throw notAnswering();
    }
    return dirs;
  }

  /**
   * The home's folder on Mercbot's own storage, whatever the home keeps its files in now: what a move to or from
   * Mercbot's storage copies (D-80, fileMoves.js). Refused while the shared volume isn't mounted, so a move never copies
   * an empty folder over a person's files, nor fills a server's own disk.
   */
  async function ownFolder(homeId) {
    return bucketFolder(`homes/${homeId}`, { fresh: true });
  }

  /** Deletes the home's folder on Mercbot's own storage, wherever it's kept: a move's old or cancelled copy (D-80). */
  async function removeOwnFolder(homeId) {
    if (!(await available())) throw unavailable();
    if (bucket?.tree) return bucket.tree.removeTree(`homes/${homeId}`);
    await fs.rm(path.join(base, "homes", String(homeId)), { recursive: true, force: true });
  }

  // Bots' whole command outputs (D-48) by chat_bots id, on the shared volume outside every chat's folders: /runs, read-only.
  const runsRoot = path.join(base, "runs");
  const runsFolder = (chatBotId, how) => bucketFolder(`runs/${chatBotId}`, how);
  /** Sends a bot's command outputs in a chat written here to the bucket. */
  const settleRuns = (chatBotId) => pushFolder(`runs/${chatBotId}`);
  const runOutputKept = (chatBotId, name) => outputKept({ runsRoot, bucket, available }, chatBotId, name);

  // A bot's own computer in a chat and a chat's own computer: their screenshots and saved browsers (D-50).
  const computers = createComputerFolders({ base, bucket, available, unavailable, bucketFolder, pushFolder });

  /** Removes a bot's command outputs in a chat, wherever they're kept: the chat was deleted. */
  async function removeRunsFolder(chatBotId) {
    if (!/^\d+$/u.test(String(chatBotId))) throw new Error("Removing a bot's command outputs in a chat needs its chat_bots id.");
    if (bucket?.tree) return bucket.tree.removeTree(`runs/${chatBotId}`);
    await fs.rm(path.join(runsRoot, String(chatBotId)), { recursive: true, force: true });
  }

  /**
   * Removes a deleted chat's folder (/files/chat), wherever the home keeps its files: Mercbot's own storage or the
   * home's (D-26), whose synced tree then sends the removal on.
   */
  async function removeChatFolder(homeId, chatId) {
    if (!/^\d+$/u.test(String(homeId)) || !/^\d+$/u.test(String(chatId))) throw new Error("A chat's folder needs its home and chat.");
    const { own, home } = await homeFolder(homeId, { reading: false });
    const dir = path.join(home, "chats", String(chatId));
    if (!own && bucket?.tree) return bucket.tree.removeTree(inBucket(dir));
    await fs.rm(dir, { recursive: true, force: true });
    if (own) await settle(homeId);
  }

  /** The command outputs kept, wherever they are, and how to remove them (D-48): runOutputsIn. */
  const { runOutputs, removeRunOutput, removeRunOutputs } = runOutputsIn({ runsRoot, bucket, available });

  // People's profile pictures (D-19, profilePictures.js), on Mercbot's own shared volume as well,
  // outside every person's folders, never on a server's own disk.
  // With the bucket, `userId` names the person whose folder is pulled first.
  async function profilePicturesFolder(userId) {
    if (userId === undefined) return bucketFolder("profile-pictures");
    await bucketFolder(`profile-pictures/${userId}`);
    return path.join(base, "profile-pictures");
  }
  /** Sends a person's profile picture written or removed here to the bucket. */
  const settleProfilePicture = (userId) => pushFolder(`profile-pictures/${userId}`);
  /**
   * Whether a person's picture ("<user>/avatar" in the pictures' folder) is kept, never reading it: with the bucket, one
   * list of the person's folder there (settleProfilePicture sends a change at once), else the file on the volume.
   */
  async function profilePictureExists(rel) {
    if (!await available()) throw unavailable();
    const parts = String(rel).split("/");
    if (!bucket?.tree) return Boolean((await fs.stat(path.join(base, "profile-pictures", ...parts)).catch(() => null))?.isFile());
    const names = await bucket.tree.children(["profile-pictures", ...parts.slice(0, -1)].join("/")).catch(() => null);
    if (!names) throw unavailable();
    return names.includes(parts.at(-1));
  }

  /**
   * A folder of a copy built on Mercbot's own, by its name, beside the store's folders on the shared volume (or in the
   * data folder's files, without one; D-90): outside every person's, home's and computer's folders, so no route serves it
   * and no bot's sandbox mounts it, and made for this server's user alone (mode 700). A name the store already uses, or
   * one that isn't a short lowercase word with hyphens, is refused; so is every name while the volume isn't mounted
   * (files_unavailable).
   * @param {string} name
   */
  async function privateFolder(name) {
    if (!PRIVATE_NAME.test(String(name)) || STORE_FOLDERS.has(name)) {
      throw new Error(`"${name}" can't be a private folder's name: use 3 to 41 lowercase letters, digits and hyphens, not one of ${[...STORE_FOLDERS].join(", ")}.`);
    }
    const dir = await bucketFolder(name);
    await fs.chmod(dir, 0o700);
    return dir;
  }

  /**
   * "/files/chat/a/b.docx" → the real path, or null outside the place's folders; for writing unless `reading`, which in a
   * folder the place only reads is refused (files_wider_needs_card), wherever its links lead (landsWritable; an `entry`
   * that exists is checked by existingEntry instead).
   */
  async function resolve(place, virtualPath, { reading = false, entry = false } = {}) {
    const dirs = await folders(place, { reading });
    const real = realIn(dirs, virtualPath, { reading });
    if (real && !reading && !entry) await landsWritable(dirs, real);
    return real;
  }

  /**
   * An existing regular file the bot may reach, and the folder it really is in ("chat", "bot", "shared" or "db"). The app
   * sandbox lets a bot make links, so the link-free real path is checked too: a link never leads a download elsewhere.
   * Where the home keeps its files is asked once.
   */
  async function existingEntry(place, virtualPath, { folder = false, reading = false } = {}) {
    const { dirs, synced, refresh } = await foldersOf(place, { reading });
    const real = realIn(dirs, virtualPath, { reading });
    if (!real) throw outside();
    const found = (stat) => stat?.isFile() || (folder && stat?.isDirectory());
    let stat = await fs.lstat(real).catch(() => null);
    // Kept elsewhere (D-91), it may have come since this server last looked: looked for once more, just pulled.
    if (!found(stat) && synced) {
      await refresh();
      stat = await fs.lstat(real).catch(() => null);
    }
    if (!found(stat)) throw fileGone();
    const entry = await entryAt(dirs, await allowedOf(dirs), real, stat, { reading });
    // A folder is taken whole (a copy of it): only when every record's file in it is the reader's to read.
    if (entry.folder === "db") await guardDb(place, dirs, entry.real, { whole: entry.stat.isDirectory() });
    return entry;
  }
  /** An existing file to read, or to change in place with `writing` (refused while the home's files are moved). */
  const existingFile = (place, virtualPath, { writing = false } = {}) => existingEntry(place, virtualPath, { reading: !writing });

  /** A file existingFile or existingFiles found, opened, and the file opened checked (openFoundIn). */
  const openFound = (place, file, how) => openFoundIn(foldersOf, place, file, how);

  /** An existing file the bot may reach, opened (existingFile, then openFound); the caller closes its `handle`. */
  const openFile = async (place, virtualPath, how) => openFound(place, await existingFile(place, virtualPath, how), how);

  /** The bytes of a file existingFile or existingFiles found (readFoundIn), and of one by its path (`readBytes`). */
  const readFound = (place, file, how) => readFoundIn(openFound, place, file, how);
  const readBytes = async (place, virtualPath, how) => readFound(place, await existingFile(place, virtualPath), how);

  /** `work` given the file opened (openFile), closed once it's done. */
  const withFile = async (place, virtualPath, work, how) => withOpened(await openFile(place, virtualPath, how), work);

  /**
   * existingFile for many paths of one place at once (existingFilesIn), each Database file the reader's: checked
   * together (databaseReads.js refusals), one gate lookup a table however many of its records' files are named.
   */
  async function existingFiles(place, virtualPaths) {
    const answers = await existingFilesIn(foldersOf, place, virtualPaths);
    const inDb = answers.filter((one) => one.file?.folder === "db");
    const reads = inDb.length ? dbReadsOf(place) : null;
    if (!reads) return answers;
    const { dirs } = await foldersOf(place, { reading: true, pull: false });
    const parts = await Promise.all(inDb.map((one) => dbPartsOf(dirs, one.file.real)));
    const refused = await reads.refusals(parts.map((each) => each ?? []));
    inDb.forEach((one, index) => {
      if (!refused[index]) return;
      delete one.file;
      one.error = refused[index];
    });
    return answers;
  }

  /** The parts of a real path under a place's Database files (["tables", table, record, …]), or null outside them. */
  async function dbPartsOf(dirs, real) {
    const root = dirs.db && (await fs.realpath(dirs.db).catch(() => null));
    const at = await fs.realpath(real).catch(() => real);
    if (!root || (at !== root && !at.startsWith(root + path.sep))) return null;
    return path.relative(root, at).split(path.sep).filter(Boolean);
  }

  /** The table folders a place's Database files hold (tables/<table>). */
  const tableFolders = async (dirs) => (await fs.readdir(path.join(dirs.db, "tables"), { withFileTypes: true }).catch(() => []))
    .filter((entry) => entry.isDirectory()).map((entry) => entry.name);

  /**
   * The place's reader's reads of its Database files, for one call of the store's (databaseReads.js readsOf), or null
   * where nothing is checked: no reads plugged in, or the apps' own read, which their gate checked (`gateChecked`).
   */
  const dbReadsOf = (place) => (databaseReads && place?.[READER] !== GATED ? databaseReads.readsOf(String(place.homeId), readerOf(place)) : null);

  /**
   * Refuses a Database file or folder (`real`, link-free) its place's reader may not read (databaseReads.js check): a
   * table they can't read 403, a record that isn't theirs 404; `whole`, a folder taken as it is.
   */
  async function guardDb(place, dirs, real, { whole }) {
    const reads = dbReadsOf(place);
    const parts = reads && (await dbPartsOf(dirs, real));
    if (parts) await reads.check(parts, { whole, held: () => tableFolders(dirs) });
  }

  /**
   * Of `entries` in a folder of a place's Database files (directory entries, or anything with a `name`), those its
   * reader may see, by the folder's parts (["tables", …]), with `reads` (dbReadsOf).
   */
  async function keptIn(reads, folderParts, entries) {
    if (!entries.length) return entries;
    const refused = await reads.refusals(entries.map((entry) => [...folderParts, entry.name]));
    return entries.filter((_entry, index) => !refused[index]);
  }

  /**
   * An existing folder the bot may reach and change, one of its folders ("/files/chat") or a folder in one, by its
   * link-free real path and the path the bot gives it: what a coding run's own sandbox is given (D-77), so a link can't
   * lead it anywhere else. A folder the place only reads is refused (D13); one that isn't there, or is a link, is refused in
   * a folder's words (folderGone).
   */
  async function existingFolder(place, virtualPath) {
    const value = path.posix.normalize(String(virtualPath || "").trim()).replace(/(.)\/$/u, "$1");
    const dirs = await folders(place);
    const root = rootsOf(dirs).find(([prefix]) => prefix === value);
    if (!root) return { real: (await existingEntry(place, value, { folder: true }).catch(asFolderGone)).real, virtualPath: value };
    if (dirs.readOnly.includes(root[2])) throw onlyReads(root[0], dirs);
    const real = await fs.realpath(root[1]).catch(() => null);
    if (!real || !(await fs.lstat(real)).isDirectory()) throw folderGone();
    return { real, virtualPath: value };
  }

  /** The place's folders a listing names, by key: chat, bot and shared, each when the place has it. */
  const sectionsOf = (dirs) => rootsOf(dirs).map(([prefix, dir, key]) => [key, dir, prefix]);
  const visible = (entries) => entries.filter((entry) => !entry.name.startsWith("."));

  /** The files among a folder's entries as { path, size, modified }, STAT_BATCH looked at at a time. */
  async function filesIn(dir, prefix, entries) {
    const files = [];
    for (let start = 0; start < entries.length; start += STAT_BATCH) {
      const batch = await Promise.all(entries.slice(start, start + STAT_BATCH).map(async (entry) => {
        const stat = await fs.stat(path.join(dir, entry.name)).catch(() => null);
        return stat && { path: `${prefix}/${entry.name}`, size: stat.size, modified: stat.mtime.toISOString() };
      }));
      files.push(...batch.filter(Boolean));
    }
    return files;
  }

  /**
   * A folder's files, then its sub-folders' in turn, until WALK_LIMIT files are found. `found.enter`, when given, keeps
   * those of a folder's entries the walk may go on with (in Database files, those the reader may read).
   */
  async function walk(dir, prefix, found) {
    const listed = visible(await fs.readdir(dir, { withFileTypes: true }).catch(() => []));
    const entries = found.enter ? await found.enter(prefix, listed) : listed;
    const files = entries.filter((entry) => entry.isFile());
    const room = WALK_LIMIT - found.entries.length;
    found.entries.push(...(await filesIn(dir, prefix, files.slice(0, room))));
    if (files.length > room) found.partial = true;
    for (const entry of entries.filter((each) => each.isDirectory())) {
      if (found.entries.length >= WALK_LIMIT) {
        found.partial = true;
        return found;
      }
      await walk(path.join(dir, entry.name), `${prefix}/${entry.name}`, found);
    }
    return found;
  }

  /**
   * The files in the place's folders and all their sub-folders, each folder's newest 300: { chat, bot
   * and shared (each when the place has it), left, partial }. `left` counts, for each folder
   * with more, the older files left out. A folder named in `partial` has more than 5,000 files; its
   * walk stopped there, so its 300 are the newest of the first 5,000 found. The bots' turns and
   * tools read this; the file browser reads one folder at a time (listFolder).
   */
  async function list(place) {
    const dirs = await prepare(place, { reading: true });
    const listing = {};
    const left = {};
    const partial = [];
    const sections = sectionsOf(dirs);
    // Database files only as the reader may read their records: the walk never goes into a table or a record they
    // can't read, so what they can isn't left past WALK_LIMIT by what they can't. Below a record, all is theirs.
    const reads = dbReadsOf(place);
    const enter = async (prefix, entries) => {
      const folderParts = prefix.slice(DB.length + 1).split("/").filter(Boolean);
      return folderParts.length < 3 ? keptIn(reads, folderParts, entries) : entries;
    };
    const walked = await Promise.all(sections.map(([key, dir, prefix]) =>
      walk(dir, prefix, { entries: [], partial: false, ...(key === "db" && reads ? { enter } : {}) })));
    sections.forEach(([key], index) => {
      const all = walked[index].entries.sort(byNewest);
      listing[key] = all.slice(0, LIST_LIMIT);
      if (all.length > LIST_LIMIT) left[key] = all.length - LIST_LIMIT;
      if (walked[index].partial) partial.push(key);
    });
    return { ...listing, left, partial };
  }

  /**
   * Every file in the place's folders and their sub-folders, hidden ones too unless `hidden` is false (as `list` leaves
   * them out), changed at or after `since` (a time in ms), by its path, newest first. Unlike `list` it has no limit, so it
   * costs what the place holds: a copy that checks pictures and videos asks it, once a command ends, for every file the
   * command may have written (D-90), and the shell when a command's place holds a folder `list` stopped in (shell.js).
   * Database files are left out: a command only reads them, and the apps' gate checks what it writes there (D-130).
   */
  async function changedSince(place, since, { hidden = true } = {}) {
    const changed = [];
    async function walkAll(dir, prefix) {
      const entries = (hidden ? (all) => all : visible)(await fs.readdir(dir, { withFileTypes: true }).catch(() => []));
      const files = await filesIn(dir, prefix, entries.filter((entry) => entry.isFile()));
      changed.push(...files.filter((file) => Date.parse(file.modified) >= since));
      for (const entry of entries.filter((each) => each.isDirectory())) await walkAll(path.join(dir, entry.name), `${prefix}/${entry.name}`);
    }
    for (const [key, dir, prefix] of sectionsOf(await prepare(place, { reading: true }))) if (key !== "db") await walkAll(dir, prefix);
    return changed.sort(byNewest).map((file) => file.path);
  }

  /**
   * The real folder at a folder path of the place ("/files/bot" or "/files/bot/Invoices"), null
   * when it isn't there (any more), or an error outside the place's folders or for a file.
   */
  async function folderAt(place, at) {
    // Only that folder is brought up to date from where the files are kept, and only what's straight in it: showing a
    // folder never fetches what its sub-folders, or the place's other folders, hold.
    const { dirs, synced, pullOne } = await foldersOf(place, { reading: true, pull: false });
    await madeHere(place, dirs);
    const root = rootsOf(dirs).find(([prefix]) => prefix === at);
    const real = root ? root[1] : realIn(dirs, at, { reading: true });
    if (!real) throw outside();
    const isEntry = (stat) => stat?.isFile() || stat?.isDirectory();
    await pullOne(real);
    if (root) return root[1];
    let stat = await fs.lstat(real).catch(() => null);
    // Kept elsewhere, it may have come since this server last looked: looked for once more, just pulled.
    if (!isEntry(stat) && synced) {
      await pullOne(real, { fresh: true });
      stat = await fs.lstat(real).catch(() => null);
    }
    if (!isEntry(stat)) return null;
    const found = await entryAt(dirs, await allowedOf(dirs), real, stat, { reading: true });
    if (found.folder === "db") await guardDb(place, dirs, found.real, { whole: false });
    if (!found.stat.isDirectory()) throw new FilesError(400, "That's a file, not a folder.", { code: "files_not_folder" });
    return found.real;
  }

  /**
   * What's directly in one of the place's folders, for the file browser: { path, entries, left, partial }. `entries` are
   * its sub-folders ({ path, folder: true }, by name), then its newest 300 files ({ path, size, modified }); `left` counts
   * its older files left out. Its first 5,000 files are looked at, and apart from them its first 5,000 sub-folders by
   * name, which Copy to… and Move to… go into; `partial` says it has more. A folder that isn't there (any more) is empty.
   * With `q` (Find), only the entries whose name has it, in any case, chosen from the whole folder before the newest 300.
   */
  async function listFolder(place, virtualFolder, { q = "" } = {}) {
    const at = path.posix.normalize(String(virtualFolder || "").trim()).replace(/(?<=.)\/+$/u, "");
    const dir = await folderAt(place, at);
    const words = String(q).trim().toLowerCase();
    let entries = (dir ? visible(await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) : [])
      .filter((entry) => entry.name.toLowerCase().includes(words));
    // In Database files, only the tables and records the reader may read (guardDb).
    const reads = dir ? dbReadsOf(place) : null;
    const inDb = reads ? await dbPartsOf((await foldersOf(place, { reading: true, pull: false })).dirs, dir) : null;
    if (inDb) entries = await keptIn(reads, inDb, entries);
    const allFolders = entries.filter((entry) => entry.isDirectory()).map((entry) => `${at}/${entry.name}`).sort((a, b) => a.localeCompare(b));
    const allFiles = entries.filter((entry) => entry.isFile());
    const files = (await filesIn(dir, at, allFiles.slice(0, WALK_LIMIT))).sort(byNewest);
    return {
      path: at,
      entries: [...allFolders.slice(0, WALK_LIMIT).map((folder) => ({ path: folder, folder: true })), ...files.slice(0, LIST_LIMIT)],
      left: Math.max(0, files.length - LIST_LIMIT),
      partial: allFiles.length > WALK_LIMIT || allFolders.length > WALK_LIMIT
    };
  }

  /**
   * Moving between the folders is how a file becomes the chat's, the bot's or the home's (D-21, D-47, D13); moving
   * within one renames. Folders move too, never a folder into itself. A folder the place only reads takes nothing and
   * gives nothing up.
   */
  async function move(place, from, to) {
    await prepare(place);
    const source = await existingEntry(place, from, { folder: true });
    const target = await resolve(place, to);
    if (!target) {
      throw new FilesError(400, `Files can only go in ${placeFolders(place)}.`, {
        code: "files_file_destination_invalid"
      });
    }
    if (await fs.lstat(target).then(() => true, () => false)) throw nameTaken(target);
    if (source.stat.isDirectory() && (target + path.sep).startsWith(source.real + path.sep)) {
      throw new FilesError(400, "A folder can't go inside itself.", { code: "files_folder_into_itself" });
    }
    await renameFound(source, target);
  }

  /** Deletes a file, or an empty folder but with `folder: false`, never one of the place's own folders (removeFound). */
  const remove = async (place, virtualPath, { folder = true } = {}) => removeFound(await existingEntry(place, virtualPath, { folder }));

  async function makeFolder(place, virtualPath) {
    const dirs = await prepare(place);
    const target = await resolve(place, virtualPath);
    if (!target) {
      throw new FilesError(400, `Folders can only go in ${placeFolders(place)}.`, {
        code: "files_folder_destination_invalid"
      });
    }
    const stat = await fs.lstat(target).catch(() => null);
    if (stat && !stat.isDirectory()) throw nameTaken(target);
    await (await openFolderIn(target, changeableIn(dirs, await allowedOf(dirs)), { make: true })).close();
  }

  /**
   * The place's folders for a sandbox (prepare), with `dbHidden`: the Database files tables its reader can't read whole
   * (databaseReads.js hidden), which every sandbox covers with an empty folder (shell.js, the computer's desktop), each
   * made here first so a file a record gets later lands under the cover too. A sandbox given folders without `dbHidden`
   * gets no Database files at all.
   */
  async function sandboxFolders(place, how) {
    const dirs = await prepare(place, how);
    const reads = dirs.db ? dbReadsOf(place) : null;
    if (!reads) return { ...dirs, dbHidden: [] };
    const dbHidden = await reads.hidden(await tableFolders(dirs));
    for (const key of dbHidden) await fs.mkdir(path.join(dirs.db, "tables", key), { recursive: true });
    return { ...dirs, dbHidden };
  }

  /** A folder of the place to change, opened and checked (openPlaceFolder), and a file written in one (writeIn). */
  const openFolder = async (place, virtualFolder) => openPlaceFolder(await prepare(place), virtualFolder);
  const write = async (place, virtualPath, data) => writeIn(await prepare(place), virtualPath, data);

  // Copy to… and Move to… between places (fileCopies.js, D-120).
  const transfer = placeTransfer({ prepare, existingEntry, existingFolder, makeFolder, openFolder, foundFolder });

  /** Sends what changed in a private folder (privateFolder) here to the bucket. */
  function settlePrivate(name) {
    return pushFolder(name);
  }

  /**
   * Waits until what changed in the home's files here has reached where they're kept: the files bucket (D-91) and the
   * home's own storage (`settle`, D-26).
   */
  async function settleHome(homeId) {
    await pushFolder(`homes/${homeId}`);
    await settle(homeId);
  }

  /**
   * A chat's files (R6): its folder at /files/chat, with its bot's at /files/bot when `botId` is given, and the home's
   * at /files/shared. `chatKind` is the chat's: in a private chat, or when it isn't given, the bot only reads
   * /files/bot and /files/shared (D13).
   * @param {{ homeId: string | number, chatId: string | number, chatKind?: "public" | "private", botId?: string | number | null }} chat
   */
  function placeFor({ homeId, chatId, chatKind = null, botId = null }) {
    return Object.freeze({
      homeId: String(homeId),
      chatId: String(chatId),
      chatKind: chatKind === "public" ? "public" : "private",
      botId: botId == null ? null : String(botId)
    });
  }

  /** A bot's own folder (/files/bot) and the home's (/files/shared): its Knowledge files and pages, everyone's in the home. */
  const botPlace = ({ homeId, botId }) => Object.freeze({ homeId: String(homeId), botId: String(botId) });

  /** The home's own folder alone, for the home's Files page. */
  const homePlace = (homeId) => Object.freeze({ homeId: String(homeId), home: true });

  /**
   * The same place, whose bot may write in /files/bot and /files/shared even in a private chat: for what a person does
   * themselves (the file routes), or a card a person tapped (D13). Server code only: the mark can't be sent or stored.
   */
  const widened = (place) => Object.freeze({ ...place, [WIDE]: true });

  /**
   * The same place, read by `reader` (an async function answering the apps' data gate ctx for the person or bot
   * reading): its Database files are theirs as far as the gate lets them read the records (databaseReads.js). Server
   * code only, like `widened`.
   */
  const readsAs = (place, reader) => Object.freeze({ ...place, [READER]: reader });

  /** The same place, for the apps' own reads of a record's file, which their gate checked already. Server code only. */
  const gateChecked = (place) => Object.freeze({ ...place, [READER]: GATED });

  const recordFiles = createRecordFileStore({ DB, prepare, homePlace, settleHome });
  return Object.freeze({
    available,
    ownFolder,
    removeOwnFolder,
    prepare,
    resolve,
    existingFile,
    existingFiles,
    openFound,
    openFile,
    withFile,
    readFound,
    readBytes,
    existingFolder,
    list,
    changedSince,
    listFolder,
    move,
    transfer,
    remove,
    makeFolder,
    openFolder,
    write,
    settle: settleHome,
    placeFor,
    botPlace,
    homePlace,
    widened,
    asked,
    readsAs,
    gateChecked,
    useDatabaseReads,
    sandboxFolders,
    removeChatFolder,
    runsFolder,
    runOutputKept,
    removeRunsFolder,
    runsRoot,
    settleRuns,
    runOutputs,
    removeRunOutput,
    removeRunOutputs,
    work: createWorkFolders({ base, bucket, available, bucketFolder, pushFolder }), // a bot's working folders (D-184)
    computerFolder: computers.computerFolder,
    computerFile: computers.computerFile,
    computersRoot: computers.computersRoot,
    settleComputer: computers.settleComputer,
    computerIds: computers.computerIds,
    removeComputerFolder: computers.removeComputerFolder,
    profilePicturesFolder,
    settleProfilePicture,
    profilePictureExists,
    privateFolder,
    settlePrivate,
    writeRecordFile: recordFiles.writeRecordFile,
    removeRecordFile: recordFiles.removeRecordFile
  });
}
