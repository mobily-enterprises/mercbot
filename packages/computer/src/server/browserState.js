import { spawn } from "node:child_process";
import { promisify } from "node:util";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { gunzipSync, gzipSync, zstdCompress, zstdDecompress } from "node:zlib";
import { sealBytes, unsealBytes, vaultKey } from "@local/account/vault-crypto";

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
// A profile is a tar archive compressed with zstd, by Node itself rather than the zstd program, which a machine may
// lack; it's the same format `tar --zstd` writes, so profiles saved that way still open.
const compress = promisify(zstdCompress);
const decompress = promisify(zstdDecompress);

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
  const text = await readFile(path.join(profileDir, KEPT), "utf8").catch(() => "");
  try {
    return keptOf(JSON.parse(text));
  } catch {
    return keptOf(null);
  }
}

function run(command, args, input) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"] });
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
 * A bot computer's browser, saved and brought back. Without the vault key nothing is saved.
 *
 * A bot's browser state outside the machine (D-19). Workers are disposable, so a computer's
 * profile (its sign-ins, site data and open tabs, which office apps its desktop had open, D-181, and which tab was the
 * bot's, D-182) is archived without caches or service workers (`SKIP`),
 * sealed with the vault key and kept whenever the computer sleeps or its server shuts down. While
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
 * @param {(computerId: number | string) => Promise<void>} dependencies.settle Sends what was written in that folder
 *   to where the files are kept (the files bucket, D-91), before it's recorded.
 */
export function createBrowserState({ records, env, folderOf, settle }) {
  const key = vaultKey(env);
  const available = Boolean(key);

  /** `kept`: what a wake brings back besides the profile, `{ apps, botTab }` (`KEPT`). */
  async function save(computerId, profileDir, url = "", kept = {}) {
    await writeFile(path.join(profileDir, KEPT), JSON.stringify(keptOf(kept)));
    if (!available) return;
    const archive = await compress(await run("tar", ["-cf", "-", "-C", profileDir, ...EXCLUDE, "."]));
    const sealed = sealBytes(archive, key);
    const folder = await folderOf(computerId);
    const file = `profile-${Date.now()}-${randomBytes(4).toString("hex")}.sealed`;
    await writeFile(path.join(folder, file), sealed);
    await settle(computerId);
    const written = await records.saveBrowser(computerId, {
      profileFile: file,
      profileSha256: sha256(sealed),
      profileBytes: sealed.length,
      profileSavedAt: new Date().toISOString(),
      url
    });
    // The conversation is gone: so is what it would have kept.
    if (!written) {
      await rm(path.join(folder, file), { force: true });
      await settle(computerId);
      return;
    }
    const { before, saved } = written;
    if (before?.profileFile && before.profileFile !== file) {
      await rm(path.join(folder, before.profileFile), { force: true });
      await settle(computerId);
    }
    await writeFile(path.join(profileDir, MARKER), new Date(saved.profileSavedAt).toISOString());
  }

  /** The profile's record of its open windows and tabs (`Default/Sessions`): each file compressed, by its name. */
  async function openTabs(profileDir) {
    const folder = path.join(profileDir, SESSIONS);
    const files = {};
    for (const name of (await readdir(folder).catch(() => [])).toSorted()) {
      // One Chrome replaced as it was read is in the next snapshot.
      const bytes = await readFile(path.join(folder, name)).catch(() => null);
      if (bytes) files[name] = gzipSync(bytes).toString("base64");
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
    const sealed = sealBytes(held, key);
    const folder = await folderOf(computerId);
    const temporary = path.join(folder, `${COOKIES}.${randomBytes(4).toString("hex")}`);
    await writeFile(temporary, sealed);
    await rename(temporary, path.join(folder, COOKIES));
    await settle(computerId);
    await records.saveBrowser(computerId, { cookiesSha256: sha256(sealed), cookiesSavedAt: new Date().toISOString(), url });
    return fingerprint;
  }

  /** A snapshot's open tabs, in place of the profile's own, before Chrome starts and reads them. */
  async function putTabs(profileDir, tabs) {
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
    if (!row) return { cookies: [], url: "", ...keptOf(null) };
    // Saved a moment ago on another server, perhaps: looked for afresh.
    const folder = await folderOf(computerId, { fresh: true });
    if (row.profileFile) {
      const saved = new Date(row.profileSavedAt).toISOString();
      const local = await readFile(path.join(profileDir, MARKER), "utf8").catch(() => "");
      const sealed = local === saved ? null : await sealedFile(folder, row.profileFile, row.profileSha256);
      if (sealed) {
        await rm(profileDir, { recursive: true, force: true });
        await mkdir(profileDir, { recursive: true });
        await run("tar", ["-xf", "-", "-C", profileDir, ...EXCLUDE], await decompress(unsealBytes(sealed, key)));
        await writeFile(path.join(profileDir, MARKER), saved);
      }
    }
    // A snapshot newer than the profile: its server stopped without putting the computer away. Its open tabs go in
    // place of the profile's, its cookies are set once Chrome runs, its apps open again and its bot's tab is the bot's.
    // One taken before snapshots held tabs is its cookies alone; one taken before they held apps or the bot's tab
    // leaves the profile's.
    const newer = row.cookiesSha256 && (!row.profileSavedAt || new Date(row.cookiesSavedAt) > new Date(row.profileSavedAt));
    const sealedSnapshot = newer ? await sealedFile(folder, COOKIES, row.cookiesSha256) : null;
    const held = sealedSnapshot ? JSON.parse(unsealBytes(sealedSnapshot, key).toString("utf8")) : {};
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
