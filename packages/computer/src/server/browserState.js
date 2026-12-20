import { spawn } from "node:child_process";
import { promisify } from "node:util";
import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createZstdCompress, gunzipSync, gzipSync, zstdDecompress } from "node:zlib";
import { programEnv } from "./programEnv.js";

// What a profile never holds when it's saved or brought back: lock files, caches, and Chrome's service workers whole.
// Their registrations (`Database`) kept without their scripts (`ScriptCache`) left Stagehand's extension worker registered
// with no script on 28 Nov, which Chrome never started again (`DidStartWorkerFail ... 5`); with neither kept, Chrome
// registers the extension's worker again as it starts, and a website's on its next visit. Unpacking leaves them out
// too, so a profile saved before then (its registrations without their scripts) starts as well.
const SKIP = [
  "./Singleton*", "./Crashpad", "./BrowserMetrics*", "./GrShaderCache", "./GraphiteDawnCache", "./ShaderCache",
  "./GPUPersistentCache", "./component_crx_cache", "./optimization_guide_model_store", "./Safe Browsing",
  "./segmentation_platform", "./Default/Cache", "./Default/Code Cache", "./Default/GPUCache", "./Default/DawnGraphiteCache",
  "./Default/DawnWebGPUCache", "./Default/Service Worker"
];
const EXCLUDE = SKIP.map((pattern) => `--exclude=${pattern}`);
const MARKER = ".mercbot-saved-at";
// The snapshot taken while a computer is awake: its cookies and its open tabs (its name is from when it held cookies alone).
const COOKIES = "cookies.sealed";
// Chrome's record of the windows and tabs open, which it reopens as it starts (`--restore-last-session`, browserTabs.js).
const SESSIONS = path.join("Default", "Sessions");
// What a wake brings back besides Chrome's own profile, kept in the profile so it's saved and brought back with it: the
// office apps the computer's desktop had open, each with its file (D-181), which a wake opens again (openApps.js), and
// which tab was the bot's, by its last pages (D-182), which a wake takes as the bot's again (browserTabs.js).
const KEPT = ".mercbot-kept.json";
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
/**
 * What a computer's saved browser is sealed for (the account's sealed values): its chat_browser_state row, by the
 * computer's id, the profile and the snapshot each in place of a column. Each is sealed anew whenever it's saved, so it
 * moves to the keeper in use and its newest key as the computer next sleeps or changes.
 */
const PROFILE_AT = "chat_browser_state:profile";
const SNAPSHOT_AT = "chat_browser_state:cookies";
// The profile is the computer's sandbox's to change (D-47): a link it left there is never followed by this server, which
// would read its own files into what the sandbox gets back, or write over them.
const NO_LINK = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
// A profile is a tar archive compressed with zstd, by Node itself rather than the zstd program, which a machine may
// lack; it's the same format `tar --zstd` writes, so profiles saved that way still open.
const decompress = promisify(zstdDecompress);
/**
 * The most a profile's archive may hold, before it's compressed: a used profile, without the caches and service workers
 * left out (`SKIP`), is some tens of MB (its history, cookies, sites' storage and extensions), and a few sites keeping a
 * lot of their data in the browser take it past 100 MB. The archive is compressed as tar writes it and sealed in this
 * server's memory, and the sandbox decides what's in the profile: past this the save is refused (`archived`).
 */
export const PROFILE_LIMIT = 256 * 1024 * 1024;

/** Writes one of this server's own files in the profile: a link there goes first, and nothing is written through one. */
async function writeOwn(file, data) {
  await rm(file, { force: true });
  await writeFile(file, data, { flag: "wx" });
}

/**
 * The profile's record of its open tabs (`Default/Sessions`) as a folder handle, or null: each step opened without
 * following a link, through the handle of the one before, so none swapped in meanwhile leads anywhere else.
 */
async function sessionsFolder(profileDir) {
  let at = await open(profileDir, constants.O_RDONLY | constants.O_DIRECTORY).catch(() => null);
  for (const part of SESSIONS.split(path.sep)) {
    if (!at) return null;
    const next = await open(`/proc/self/fd/${at.fd}/${part}`, NO_LINK | constants.O_DIRECTORY).catch(() => null);
    await at.close();
    at = next;
  }
  return at;
}

/** A regular file of the folder `handle`, by its name, never through a link; null for anything else. */
async function fileIn(handle, name) {
  const file = await open(`/proc/self/fd/${handle.fd}/${name}`, NO_LINK).catch(() => null);
  try {
    return file && (await file.stat()).isFile() ? await file.readFile() : null;
  } finally {
    await file?.close();
  }
}

/** A list of kept apps as `{ app, file }`, each of whose fields is text; null for anything that isn't a list. */
const appsOf = (value) => (Array.isArray(value)
  ? value.filter((kept) => typeof kept?.app === "string" && typeof kept?.file === "string")
    .map(({ app, file }) => ({ app, file }))
  : null);

/** The bot's tab's last pages, each an address; null for anything else. */
const botTabOf = (value) => (
  Array.isArray(value) && value.length && value.every((page) => typeof page === "string") ? [...value] : null
);

/** What's kept besides the profile, as it's written: its office apps and its bot's tab (`KEPT`). */
const keptOf = (kept) => ({ apps: appsOf(kept?.apps) ?? [], botTab: botTabOf(kept?.botTab) });

/** What a profile was saved with besides Chrome's own (`KEPT`): no apps and no bot's tab for one saved before then. */
async function keptIn(profileDir) {
  const text = await readFile(path.join(profileDir, KEPT), { encoding: "utf8", flag: NO_LINK }).catch(() => "");
  try {
    return keptOf(JSON.parse(text));
  } catch {
    return keptOf(null);
  }
}

/**
 * The profile as a zstd-compressed tar, compressed as tar writes it, or null once tar has written more than
 * PROFILE_LIMIT, when tar is stopped and nothing more is read.
 */
async function archived(profileDir, env) {
  const child = spawn("tar", ["-cf", "-", "-C", profileDir, ...EXCLUDE, "."], { env, stdio: ["ignore", "pipe", "pipe"] });
  let errors = "";
  child.stderr.on("data", (chunk) => {
    errors = `${errors}${chunk}`.slice(-300);
  });
  const closed = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  let size = 0;
  const chunks = [];
  const counted = new Transform({
    transform(chunk, _encoding, done) {
      size += chunk.length;
      done(size > PROFILE_LIMIT ? Object.assign(new Error("The profile is too big."), { tooBig: true }) : null, chunk);
    }
  });
  const kept = new Writable({
    write(chunk, _encoding, done) {
      chunks.push(chunk);
      done();
    }
  });
  try {
    await pipeline(child.stdout, counted, createZstdCompress(), kept);
  } catch (error) {
    child.kill("SIGKILL");
    await closed.catch(() => {});
    if (error.tooBig) return null;
    throw error;
  }
  const code = await closed;
  if (code !== 0) throw new Error(`tar failed: ${errors}`);
  return Buffer.concat(chunks);
}

function run(command, args, input, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, stdio: ["pipe", "pipe", "pipe"] });
    const chunks = [];
    let errors = "";
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.stderr.on("data", (chunk) => {
      errors += chunk;
    });
    child.once("error", reject);
    child.once("close", (code) => (
      code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`${command} failed: ${errors.slice(-300)}`))
    ));
    child.stdin.end(input || undefined);
  });
}

/**
 * A bot computer's browser, saved and brought back. Without a key keeper nothing is saved.
 *
 * A bot's browser state outside the machine (D-19). Workers are disposable, so a computer's
 * profile (its sign-ins, site data and open tabs, which office apps its desktop had open, D-181, and which tab was the
 * bot's, D-182) is archived without caches or service workers (`SKIP`),
 * sealed for its computer (PROFILE_AT) and kept whenever the computer sleeps or its server shuts down; one whose archive passes
 * PROFILE_LIMIT isn't saved, and the one saved before stays. While
 * it's awake its cookies and open tabs are snapshotted too when they change, so even a machine that dies without
 * warning loses at most a few seconds of them. Waking on any server restores the newest of both.
 *
 * The sealed bytes are files in the computer's folder on the shared volume (`folderOf`, D-50);
 * PostgreSQL keeps only which profile file is current, its sha256 and size, and the snapshot's
 * sha256 (`cookiesSha256`). A profile is written under a new name, recorded, and only then is the old one removed,
 * so a crash at any point leaves a whole profile to restore. Files whose sha256 doesn't match the
 * record are ignored.
 * @param {object} dependencies
 * @param {import("./types.js").ComputerRecords} dependencies.records the saved browsers' records
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} dependencies.env
 * @param {(computerId: number | string, how?: { fresh?: boolean }) => Promise<string>} dependencies.folderOf The
 *   computer's folder on the shared volume, brought up to date (`fresh`: even if it was a moment ago).
 * @param {(computerId: number | string, name?: string) => Promise<void>} dependencies.settle Sends what was written in
 *   that folder to where the files are kept (the files bucket, D-91), before it's recorded: the file `name` names alone,
 *   written or removed, or without one the whole folder.
 * @param {import("@local/account/server/types").SealedValues | null | undefined} dependencies.sealed the account's sealed
 *   values; without them (or a key keeper) nothing is saved
 */
export function createBrowserState({ records, env, folderOf, settle, sealed }) {
  const available = Boolean(sealed?.ready);
  // tar gets none of the server's secrets (programEnv.js).
  const tarEnv = programEnv(env);

  /** `kept`: what a wake brings back besides the profile, `{ apps, botTab }` (`KEPT`). */
  async function save(computerId, profileDir, url = "", kept = {}) {
    await writeOwn(path.join(profileDir, KEPT), JSON.stringify(keptOf(kept)));
    if (!available) return;
    const archive = await archived(profileDir, tarEnv);
    if (!archive) {
      console.warn(`Computer ${computerId}'s browser profile is bigger than ${PROFILE_LIMIT / 1024 / 1024} MB, the most Mercbot saves of one: it isn't saved, and the one saved before stays.`);
      return;
    }
    const sealedArchive = await sealed.sealBytes(archive, PROFILE_AT, String(computerId));
    const folder = await folderOf(computerId);
    const file = `profile-${Date.now()}-${randomBytes(4).toString("hex")}.sealed`;
    await writeFile(path.join(folder, file), sealedArchive);
    await settle(computerId, file);
    const written = await records.saveBrowser(computerId, {
      profileFile: file,
      profileSha256: sha256(sealedArchive),
      profileBytes: sealedArchive.length,
      profileSavedAt: new Date().toISOString(),
      url
    });
    // The conversation is gone: so is what it would have kept.
    if (!written) {
      await rm(path.join(folder, file), { force: true });
      await settle(computerId, file);
      return;
    }
    const { before, saved } = written;
    if (before?.profileFile && before.profileFile !== file) {
      await rm(path.join(folder, before.profileFile), { force: true });
      await settle(computerId, before.profileFile);
    }
    await writeOwn(path.join(profileDir, MARKER), new Date(saved.profileSavedAt).toISOString());
  }

  /** The profile's record of its open windows and tabs (`Default/Sessions`): each file compressed, by its name. */
  async function openTabs(profileDir) {
    const files = {};
    const folder = await sessionsFolder(profileDir);
    if (!folder) return files;
    try {
      for (const name of (await readdir(`/proc/self/fd/${folder.fd}`).catch(() => [])).toSorted()) {
        // One Chrome replaced as it was read is in the next snapshot.
        const bytes = await fileIn(folder, name).catch(() => null);
        if (bytes) files[name] = gzipSync(bytes).toString("base64");
      }
    } finally {
      await folder.close();
    }
    return files;
  }

  /**
   * While it's awake: its cookies, its open tabs (from the profile Chrome is using), its desktop's open office apps and
   * its bot's tab (`kept`, as `save` takes it), with the page it's on, sealed to `cookies.sealed` (written whole, then
   * renamed into place) unless they're what the last snapshot held (`last`, as this returned it). Returns what this one
   * holds.
   */
  async function snapshot(computerId, { cookies, profileDir, url = "", kept = {}, last = "" }) {
    if (!available) return last;
    const tabs = profileDir ? await openTabs(profileDir) : {};
    const held = Buffer.from(JSON.stringify({ cookies, tabs, ...keptOf(kept) }));
    const fingerprint = sha256(held);
    if (fingerprint === last) return last;
    const sealedSnapshot = await sealed.sealBytes(held, SNAPSHOT_AT, String(computerId));
    const folder = await folderOf(computerId);
    const temporary = path.join(folder, `${COOKIES}.${randomBytes(4).toString("hex")}`);
    await writeFile(temporary, sealedSnapshot);
    await rename(temporary, path.join(folder, COOKIES));
    await settle(computerId, COOKIES);
    await records.saveBrowser(computerId, { cookiesSha256: sha256(sealedSnapshot), cookiesSavedAt: new Date().toISOString(), url });
    return fingerprint;
  }

  /** A snapshot's open tabs, in place of the profile's own, before Chrome starts and reads them. */
  async function putTabs(profileDir, tabs) {
    // Before Chrome starts, so nothing changes the profile meanwhile: a Default that isn't a folder (a link) goes first.
    const own = path.join(profileDir, path.dirname(SESSIONS));
    if ((await lstat(own).catch(() => null))?.isDirectory() === false) await rm(own, { force: true });
    const folder = path.join(profileDir, SESSIONS);
    await rm(folder, { recursive: true, force: true });
    await mkdir(folder, { recursive: true });
    for (const [name, data] of Object.entries(tabs)) {
      await writeFile(path.join(folder, path.basename(name)), gunzipSync(Buffer.from(data, "base64")));
    }
  }

  /** A saved file's bytes, or null when it's missing or isn't the one recorded. */
  async function sealedFile(folder, file, expected) {
    const bytes = await readFile(path.join(folder, file)).catch(() => null);
    if (bytes && sha256(bytes) === expected) return bytes;
    console.warn(`A saved browser file (${file}) is ${bytes ? "not the one recorded" : "missing"}; it isn't restored.`);
    return null;
  }

  /**
   * Before Chrome starts: put the newest saved profile in place, with the open tabs of a snapshot newer than it, and say
   * which cookies and page to bring back once it's running, which office apps to open again and which tab was the
   * bot's (each the snapshot's, else the profile's).
   */
  async function restore(computerId, profileDir) {
    // Without the key nothing was saved: the profile on this machine is as it was left, with what it kept.
    if (!available) return { cookies: [], url: "", ...(await keptIn(profileDir)) };
    const row = await records.savedBrowser(computerId);
    // This machine's copy of a profile it saved or brought back (its marker) whose saved browser was forgotten since, by
    // a Reset where the computer ran then: it goes too, so what the Reset took away never comes back here.
    if (!row?.profileFile && (await lstat(path.join(profileDir, MARKER)).catch(() => null))) {
      await rm(profileDir, { recursive: true, force: true });
      await mkdir(profileDir, { recursive: true });
    }
    if (!row) return { cookies: [], url: "", ...keptOf(null) };
    // Saved a moment ago on another server, perhaps: looked for afresh.
    const folder = await folderOf(computerId, { fresh: true });
    if (row.profileFile) {
      const saved = new Date(row.profileSavedAt).toISOString();
      const local = await readFile(path.join(profileDir, MARKER), "utf8").catch(() => "");
      const savedProfile = local === saved ? null : await sealedFile(folder, row.profileFile, row.profileSha256);
      if (savedProfile) {
        const archive = await sealed.openBytes(savedProfile, PROFILE_AT, String(computerId));
        await rm(profileDir, { recursive: true, force: true });
        await mkdir(profileDir, { recursive: true });
        await run("tar", ["-xf", "-", "-C", profileDir, ...EXCLUDE], await decompress(archive), tarEnv);
        await writeOwn(path.join(profileDir, MARKER), saved);
      }
    }
    // A snapshot newer than the profile: its server stopped without putting the computer away. Its open tabs go in
    // place of the profile's, its cookies are set once Chrome runs, its apps open again and its bot's tab is the bot's.
    // One taken before snapshots held tabs is its cookies alone; one taken before they held apps or the bot's tab
    // leaves the profile's.
    const newer = row.cookiesSha256 && (!row.profileSavedAt || new Date(row.cookiesSavedAt) > new Date(row.profileSavedAt));
    const sealedSnapshot = newer ? await sealedFile(folder, COOKIES, row.cookiesSha256) : null;
    const held = sealedSnapshot ? JSON.parse((await sealed.openBytes(sealedSnapshot, SNAPSHOT_AT, String(computerId))).toString("utf8")) : {};
    const { cookies = [], tabs = {}, apps, botTab } = Array.isArray(held) ? { cookies: held } : held;
    if (Object.keys(tabs).length) await putTabs(profileDir, tabs);
    const profile = await keptIn(profileDir);
    return {
      cookies,
      url: row.url || "",
      apps: appsOf(apps) ?? profile.apps,
      botTab: botTabOf(botTab) ?? profile.botTab
    };
  }

  /** Reset: the saved browser goes (the computer's screenshots stay, with its chat). */
  async function forget(computerId) {
    await records.forgetBrowser(computerId);
    const folder = await folderOf(computerId);
    for (const name of await readdir(folder).catch(() => [])) {
      if (name.startsWith("profile-") || name.startsWith(COOKIES)) await rm(path.join(folder, name), { force: true });
    }
    await settle(computerId);
  }

  return Object.freeze({
    available,
    save,
    snapshot,
    restore,
    forget
  });
}
