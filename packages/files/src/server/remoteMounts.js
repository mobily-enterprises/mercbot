import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { existsSync, mkdtempSync, watch } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { dataFolder } from "@local/account/data-folder";
import { delayUntil } from "@local/notices/server/wakeLoop";
import { driveStandIn } from "./driveStorage.js";
import { FilesError } from "./fileStore.js";
import { startGateway } from "./gateway.js";
import { toolsDir } from "./gvisor.js";
import { createSyncedTree } from "./syncedTree.js";
import { ownOrigin } from "./ownMachine.js";

const run = promisify(execFile);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A home's own storage (D-26): WebDAV, or a Google Drive folder (D-80), reached through rclone's remote control
// (`rclone rcd`, one per home on each server that needs it) with no mount and no FUSE (D-91). The home's folders are a
// working copy here (syncedTree.js), so the apps, the sandbox and the desktop work on them like on any other folder:
// pulled from the storage before they're read, pushed after a write, a reply or a command (`settle`) and every
// PUSH_EVERY_MS, and pushed whole before the server stops. The copy never outlives its use here (D-317): it's removed
// when the home's storage stops here (`stop`: the server stopping, a move done, other settings), by the server's first
// sweep (`startSweeping`: what an earlier run left), and every SWEEP_MS once the home's storage is gone (`kept`: the home
// deleted, its Google Drive account removed or needing signing in again for a day, another place chosen), with whatever
// it held. Every server sweeps its own
// copies, so the removal reaches each server that has one. Proven on 2026-10-25 against WebDAV, through a mount, which
// taught two rules kept here:
// - Before a reply is reported done, and before the server stops, Mercbot waits until what was saved has reached the
//   storage (`settle`). A machine that vanishes after that loses nothing.
// - The control socket needs a short path, and a stale one is removed before starting.
// Each server works on its own copy; another server's changes show at the next pull, within about a second.
// rclone asks this server for each Drive key (`token`) at DRIVE_TOKEN_PATH on its own port: its refresh key is a random
// key of that home's rclone, known only to this process, and the account's own permission stays here. Each key it gets
// lasts at most KEY_SECONDS; the home's rclone reads the home's choice and the account's key again every
// CHECK_SECONDS, so it follows its account and the home's choice within minutes (signed out, signed in again, renewed
// by another server, the home's files kept elsewhere), and a renewed key reaches rclone within a minute.
// rclone only asks for a key once its own has run out, even when Drive turns that key down (access removed in the
// Google account): Mercbot hears it in what rclone answers or logs and asks for a new one at once (`keyRefused`), once
// per key, waiting longer each time a renewal fails for a reason other than Google refusing it, which signs the account
// out. Until a renewal works or the account is signed in again, the home's rclone is `blocked`: its saves can't reach
// Drive, so `settle` doesn't wait for them; they stay here and go with a later push.
// A server that listens on a Unix socket (MERCBOT_LISTEN_SOCKET, D-268) has no TCP address rclone could ask, so there
// rclone is handed the account's key itself, in its environment (never on disk), with no refresh key and a key address
// nothing answers (`handedToken`). In each key's last minute (SWAP_BEFORE_MS, inside the minute in which the account
// renews its key and before rclone's own 10 s margin), and whenever the key it reads every CHECK_SECONDS changed (renewed
// by another server, signed out, signed in again) or Drive turned it down and it was renewed, a new rclone with the key
// starts on a socket of its own and takes the mount's place (`swap`); the old one finishes the calls it has under way and
// stops, at the latest when its key runs out (`drain`). Signed out, the new rclone has no key and the mount is `blocked`.
// A move's runs (`transfer`) are handed their keys too, run until just before the soonest runs out (`--max-duration`,
// rclone then exits RAN_OUT) and run again with fresh ones, the copy carrying on where it stopped.
const PUSH_EVERY_MS = 2000;
// How often a server removes its working copies whose home's storage is gone (D-317), a Drive signed out for a day
// included: as often as a Drive mount looks at
// its key and the home's choice, so a copy goes within minutes, at one read of the homes' rows and one of their Drive
// accounts a sweep, whatever the number of copies.
const SWEEP_MS = 4 * 60 * 1000;
// A mount nothing used and with nothing to send for this long sleeps: its rclone and push loop stop until its next use.
const IDLE_MS = 10 * 60 * 1000;
const SETTLE_MS = 30000;
const KEY_SECONDS = 60;
const CHECK_SECONDS = 240;
const RETRY_FIRST_MS = 15000;
const RETRY_MOST_MS = 300000;
// On a socket server (D-268): how long before a handed key runs out its rclone is swapped for one with a fresh key, how a
// run ended at its --max-duration exits, and how often a move runs again after a key Drive turned down was renewed.
const SWAP_BEFORE_MS = 50000;
const RAN_OUT = 10;
const RERUNS = 3;
// A key address nothing answers: rclone handed its key never asks Google's own endpoint for another.
const NO_KEY_URL = "http://127.0.0.1:1/";
export const DRIVE_TOKEN_PATH = "/api/files/drive-token";
// Why a mount's rclone is refused for good: its account needs signing in again or was removed, or it's no longer the
// home's choice. Anything else is "not now".
const REFUSED = Object.freeze(["files_storage_sign_in_again", "integrations_account_not_found", "files_storage_drive_not_chosen"]);
// What rclone logs when Drive turns its key down (Google's API library words its 401s so).
const KEY_TURNED_DOWN = /googleapi: (?:Error 401\b|got HTTP response code 401\b)/u;

function rcloneBinary(env) {
  const unpacked = path.join(toolsDir(env), "bin", "rclone");
  return existsSync(unpacked) ? unpacked : "rclone";
}

/** rclone's key for a Drive that asks this server for its keys: none yet (one long run out), and its own random `key`. */
const askingToken = (key) => ({ access_token: "", token_type: "Bearer", refresh_token: key, expiry: "2000-01-01T00:00:00Z" });

/**
 * rclone's key on a socket server (D-268): the account's own `key`, with no refresh key, so rclone never asks for
 * another; without one (refused, or not to be had now), an empty key long run out, so its calls fail as a refused key's.
 * @param {{ accessToken: string, expiresAt: number | null } | null} key
 */
const handedToken = (key) => ({
  access_token: key?.accessToken || "",
  token_type: "Bearer",
  refresh_token: "",
  expiry: !key ? "2000-01-01T00:00:00Z" : key.expiresAt ? new Date(key.expiresAt).toISOString() : "0001-01-01T00:00:00Z"
});

/**
 * A Google Drive mount's settings for rclone: its Drive backend, rooted at Mercbot's folder, with its key, `token`
 * (askingToken: none yet, so it asks `tokenUrl` for one at once with the mount's own random key; handedToken: the key
 * itself). A test copy's stand-in Drive is reached through its proxy (driveStandIn).
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 * @param {{ folderId: string }} settings
 * @param {{ token: object, tokenUrl: string }} key
 */
function driveEnvironment(env, settings, { token, tokenUrl }, remote = "PERSON") {
  const standIn = driveStandIn(env);
  const config = `RCLONE_CONFIG_${remote}_`;
  return {
    PATH: env.PATH,
    [`${config}TYPE`]: "drive",
    [`${config}SCOPE`]: "drive",
    [`${config}ROOT_FOLDER_ID`]: settings.folderId,
    // rclone sends these with each key request; this server's address ignores them.
    [`${config}CLIENT_ID`]: "mercbot",
    [`${config}CLIENT_SECRET`]: "mercbot",
    [`${config}TOKEN_URL`]: tokenUrl,
    [`${config}TOKEN`]: JSON.stringify(token),
    ...(standIn?.proxy ? { HTTPS_PROXY: standIn.proxy } : {})
  };
}

/** rclone trusts a test copy's stand-in Drive (driveStandIn), which has no rate limit to keep to. */
const standInFlags = (env) => (driveStandIn(env)?.ca ? ["--ca-cert", driveStandIn(env).ca, "--drive-pacer-min-sleep", "1ms"] : []);

/**
 * rclone takes its settings from the environment, so no secret is ever written to disk or put
 * in a command line. Passwords go in "obscured", rclone's own encoding, read from stdin.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env The server's, for the tools folder and PATH.
 * @param {object} settings
 */
async function environment(env, settings, remote = "PERSON") {
  const obscure = await new Promise((resolve, reject) => {
    // Like every rclone here, it's given PATH and nothing else of the server's environment, where its secrets are.
    const child = spawn(rcloneBinary(env), ["obscure", "-"], { env: { PATH: env.PATH }, stdio: ["pipe", "pipe", "ignore"] });
    let out = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
    });
    child.once("error", reject);
    child.once("exit", (code) => (code === 0 ? resolve(out.trim()) : reject(new Error("rclone couldn't read the password."))));
    // An rclone that exits before reading the password refuses the write (EPIPE): its exit, above, says what happened.
    child.stdin.once("error", () => {});
    child.stdin.end(settings.password || "");
  });
  const config = `RCLONE_CONFIG_${remote}_`;
  return {
    PATH: env.PATH,
    [`${config}TYPE`]: "webdav",
    [`${config}URL`]: settings.url,
    [`${config}VENDOR`]: settings.vendor || "other",
    [`${config}USER`]: settings.user || "",
    [`${config}PASS`]: obscure
  };
}

/** What a home's WebDAV storage at a private address is told where this copy reaches none (D-208, amended). */
export const privateStorage = () =>
  new FilesError(400, "That address is on a private network, which this copy of Mercbot doesn't reach. Use your storage's address on the internet.", {
    code: "files_storage_webdav_private"
  });

/** An error rclone's remote control answered: its own sentence, such as "object not found". */
class RcloneError extends Error {}

/** One call to a home's rclone over its control socket; rclone's own failures throw RcloneError with its sentence. */
function request(socketPath, method, body = {}, timeout = 120000) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      socketPath,
      path: `/${method}`,
      method: "POST",
      headers: { "content-type": "application/json" },
      timeout
    }, (response) => {
      let text = "";
      response.on("data", (chunk) => {
        text += chunk;
      });
      response.on("end", () => {
        let answer;
        try {
          answer = JSON.parse(text || "{}");
        } catch (error) {
          reject(error);
          return;
        }
        if (response.statusCode === 200) resolve(answer);
        else reject(new RcloneError(String(answer?.error || `rclone answered ${response.statusCode}`)));
      });
    });
    req.once("error", reject);
    req.once("timeout", () => req.destroy(new Error("rclone didn't answer.")));
    req.end(JSON.stringify(body));
  });
}

const NOT_FOUND = /not found|doesn't exist|does not exist|no such/iu;
/** Whether rclone answered that what was asked for isn't there. */
const notFound = (error) => error instanceof RcloneError && NOT_FOUND.test(error.message);
const versionOf = (item) => `${item.Size}:${item.ModTime}`;

/**
 * A home's storage, through its rclone's remote control, as a synced tree's remote: `fsName` is the folder Mercbot
 * keeps there ("person:Mercbot" in WebDAV, "person:" in Drive, rooted at Mercbot's folder); a file is copied between it
 * and this server's folder by rclone itself. Each call goes to the socket `socket()` names then, through `send`:
 * the mount's rclone may be swapped for another meanwhile (D-268). `refused` hears each of rclone's answers that says
 * Drive turned its key down, with the socket that answered. rclone is another program, so a file it sends is a copy in
 * `temporary`, made here from the file as this server opened it (the synced tree's upload gives /proc/<pid>/fd/<n>).
 */
function rcloneRemote(socket, fsName, refused, temporary, send = request) {
  const at = (rel) => (rel ? `${fsName}${fsName.endsWith(":") ? "" : "/"}${rel}` : fsName);
  const call = (method, body) => {
    const used = socket();
    return send(used, method, body).catch((error) => {
      if (KEY_TURNED_DOWN.test(String(error?.message))) refused(used);
      throw error;
    });
  };
  return {
    async list(prefix) {
      let answer;
      try {
        answer = await call("operations/list", { fs: at(prefix), remote: "", opt: { recurse: true } });
      } catch (error) {
        if (notFound(error)) return [];
        throw error;
      }
      const under = (rel) => (prefix ? `${prefix}/${rel}` : rel);
      return [
        ...(prefix ? [{ path: prefix, dir: true }] : []),
        ...(answer.list || []).map((item) => item.IsDir
          ? { path: under(item.Path), dir: true }
          : { path: under(item.Path), size: item.Size, version: versionOf(item), modified: Date.parse(item.ModTime) })
      ];
    },
    async download(rel, file) {
      try {
        await call("operations/copyfile", { srcFs: fsName, srcRemote: rel, dstFs: path.dirname(file), dstRemote: path.basename(file) });
      } catch (error) {
        if (notFound(error)) return null;
        throw error;
      }
      return "";
    },
    async upload(file, rel) {
      await fs.mkdir(temporary, { recursive: true });
      const copy = path.join(temporary, `up-${randomBytes(8).toString("hex")}`);
      try {
        await fs.copyFile(file, copy);
        const { atime, mtime } = await fs.stat(file);
        await fs.utimes(copy, atime, mtime);
        await call("operations/copyfile", { srcFs: temporary, srcRemote: path.basename(copy), dstFs: fsName, dstRemote: rel });
      } finally {
        await fs.rm(copy, { force: true });
      }
      const { item } = await call("operations/stat", { fs: fsName, remote: rel });
      return item ? versionOf(item) : "";
    },
    async remove(rel) {
      await call("operations/deletefile", { fs: fsName, remote: rel }).catch((error) => {
        if (!notFound(error)) throw error;
      });
    },
    makeDir: (rel) => call("operations/mkdir", { fs: fsName, remote: rel }).then(() => {}),
    async removeDir(rel) {
      // A folder something else filled meanwhile stays.
      await call("operations/rmdir", { fs: fsName, remote: rel }).catch((error) => {
        if (!(error instanceof RcloneError)) throw error;
      });
    }
  };
}

/** Counts the calls under way on each rclone's socket, so an rclone swapped for another finishes them first (D-268). */
function callsUnderWay() {
  const calls = new Map();
  return {
    /** One call to an rclone, counted among the calls under way on its socket. */
    tracked(socket, method, body) {
      const under = calls.get(socket) ?? { count: 0, idle: new Set() };
      calls.set(socket, under);
      under.count += 1;
      return request(socket, method, body).finally(() => {
        under.count -= 1;
        if (under.count) return;
        calls.delete(socket);
        for (const done of under.idle) done();
      });
    },
    /** Resolves once no call is under way on `socket`. */
    idle: (socket) => (calls.has(socket) ? new Promise((resolve) => calls.get(socket).idle.add(resolve)) : Promise.resolve())
  };
}

/**
 * The account's key for a Drive (`driveKey` renews it in its last minute): `{ key }`, or `{ key: null }`, `refused`
 * when it's refused for good (signed out, removed, no longer the home's choice), with the `error`.
 */
async function keyNow(driveKey, mount) {
  try {
    if (!driveKey) throw new Error("This server can't give Google Drive keys.");
    return { key: await driveKey(mount.homeId, mount.settings), refused: false, error: null };
  } catch (error) {
    return { key: null, refused: REFUSED.includes(error?.code), error };
  }
}

/** What a socket server's Drive knows once its rclone was handed `got` (keyNow, D-268). */
function hand(mount, got) {
  Object.assign(mount, {
    key: got.key,
    until: Date.now() + CHECK_SECONDS * 1000,
    handed: got.key?.accessToken || "",
    handedUntil: got.key?.expiresAt || 0,
    blocked: !got.key && got.refused
  });
}

/**
 * An rclone a home's mount swapped out (D-268) stops once `idle` (no call under way on its socket), or when its key runs
 * out at `until`, whichever comes first; until then it's among the mount's `draining`, with what stops it.
 */
function drain(entry, { child, until }, idle) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  let timer = null;
  const done = () => {
    clearTimeout(timer);
    entry.draining.delete(child);
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  };
  entry.draining.set(child, done);
  // A key good for longer than a timer can wait: the timer is set again when it ends before `until`.
  const arm = () => {
    timer = setTimeout(() => (Date.now() < until ? arm() : done()), delayUntil(until, Date.now()));
    timer.unref();
  };
  arm();
  child.once("exit", () => {
    clearTimeout(timer);
    entry.draining.delete(child);
  });
  idle.then(done);
}

/**
 * One rclone run of a home's move (`transfer`) with `args`, then `extra` flags, and the environment `variables`: its exit code (null when
 * stopped), what it printed and its first errors; `notStarted` answers one that couldn't start, and `turnedDown` hears
 * rclone log that Drive turned its key down.
 */
async function runRclone(env, args, extra, variables, { onStats, signal, notStarted, turnedDown }) {
  let child;
  try {
    child = spawn(rcloneBinary(env), [
      ...args, "--config", "/dev/null", "--use-json-log", "--stats", "2s", "--stats-log-level", "NOTICE", ...standInFlags(env), ...extra
    ], { env: variables, stdio: ["ignore", "pipe", "pipe"], signal });
  } catch (error) {
    // Most failures to start come as the child's "error" below; a few are thrown here.
    return notStarted(error);
  }
  let stdout = "";
  const errors = [];
  child.stdout.on("data", (chunk) => {
    stdout += chunk;
  });
  createInterface({ input: child.stderr }).on("line", (line) => {
    if (KEY_TURNED_DOWN.test(line)) turnedDown();
    let entry = null;
    try {
      entry = JSON.parse(line);
    } catch {
      return;
    }
    if (entry?.stats) onStats(entry.stats);
    // The first errors, which say what went wrong; those after them follow from it ("context canceled").
    else if (["error", "critical"].includes(entry?.level) && errors.length < 5) errors.push(String(entry.msg).slice(0, 300));
  });
  let failed = null;
  const code = await new Promise((resolve) => {
    child.once("error", (error) => {
      if (!signal?.aborted && child.pid === undefined) failed = error;
      resolve(null);
    });
    child.once("close", (exitCode) => resolve(signal?.aborted ? null : exitCode));
  });
  if (failed) return notStarted(failed);
  return { code, stdout, errors, started: true };
}

/** What a Drive mount, or a transfer's Drive (`transfer`), knows of its keys (`driveMounts` in createRemoteMounts). */
const driveEntry = (homeId, settings) => ({
  homeId: String(homeId),
  settings,
  key: null,
  until: 0,
  handed: "",
  handedUntil: 0,
  renewing: null,
  refused: "",
  retryAt: 0,
  backoff: 0,
  blocked: false,
  swapTo: () => {}
});

/** A key request a mount's rclone can't be given a key for: `refused` once its account needs signing in again. */
export class DriveKeyError extends Error {
  constructor(refused) {
    super(refused ? "invalid_grant" : "temporarily_unavailable");
    this.refused = refused;
  }
}

/**
 * Checks a home's WebDAV storage before it's saved: it must answer, and Mercbot's folder must be creatable there.
 * One the gateway found at a private address (`reach`, createRemoteMounts's) is refused as such.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 * @param {(settings: object) => Promise<{ variables: object, refusedPrivate: () => boolean, close: () => Promise<unknown> }>} reach
 * @param {object} settings
 */
async function checkStorage(env, reach, settings) {
  const reached = await reach(settings);
  try {
    await run(rcloneBinary(env), [
      "mkdir", "person:Mercbot", "--config", "/dev/null", "--contimeout", "10s", "--timeout", "15s", "--retries", "1"
    ], { env: reached.variables, timeout: 30000 });
  } catch (error) {
    if (reached.refusedPrivate()) throw privateStorage();
    const said = String(error.stderr || "").split("\n").find((line) => /ERROR|CRITICAL|Failed/u.test(line)) || "";
    // The storage's own answer ends the line ("…: 401 Unauthorized"); the address before it may hold 401 or 403 too.
    if (/^40[13]\b|unauthori[sz]ed|forbidden/iu.test(said.slice(said.lastIndexOf(": ") + 2))) {
      throw new FilesError(400, "The storage turned down that username and password.", { code: "files_storage_sign_in_refused" });
    }
    throw new FilesError(400, "Mercbot couldn't reach that storage. Check the address.", { code: "files_storage_unreachable" });
  } finally {
    await reached.close();
  }
}

/**
 * Removing homes' working copies from `copiesDir` (D-317): a home's copy and the files fetched beside it, one removal
 * of a home after another, so a start of the home, which removes what was there first, waits for one under way.
 * @param {string} copiesDir
 * @returns {(homeId: string) => Promise<unknown>}
 */
function copyRemovals(copiesDir) {
  const removing = new Map();
  return function removeCopy(homeId) {
    const key = String(homeId);
    const dir = path.join(copiesDir, key);
    const removal = (removing.get(key) ?? Promise.resolve())
      .then(() => Promise.all([fs.rm(dir, { recursive: true, force: true }), fs.rm(`${dir}.mbsync`, { recursive: true, force: true })]))
      .finally(() => {
        if (removing.get(key) === removal) removing.delete(key);
      });
    removing.set(key, removal);
    return removal;
  };
}

/**
 * The sweeps of a server's working copies in `copiesDir` (D-317). One sweep: the homes of `mounts` whose storage is
 * gone (`kept`) are stopped without waiting for their saves, which have nowhere to go, and their copies removed; then
 * every copy no mount here holds and none is `starting` for (an earlier run's, or one whose rclone ended on its own) is
 * removed. A sweep that can't tell which storage stays keeps the copies in use until the next. `start` sweeps at once
 * (what an earlier run left: pushed as it stopped, or lost with a server that stopped without it), then every SWEEP_MS,
 * answering the first sweep; `end` stops the timer once a sweep under way is done.
 * @param {{ copiesDir: string, mounts: Map<string, any>, starting: Map<string, Promise<unknown>>,
 *   kept: (mounted: Array<{ homeId: string, settings: object }>) => Promise<Set<string>>,
 *   stop: (homeId: string, how: { settling: boolean }) => Promise<void>, removeCopy: (homeId: string) => Promise<unknown> }} parts
 */
function copySweeps({ copiesDir, mounts, starting, kept, stop, removeCopy }) {
  let sweeping = null;
  let timer = null;

  async function sweepNow() {
    const held = [...mounts.values()].filter((entry) => !entry.stopping);
    if (held.length) {
      const staying = await kept(held.map(({ homeId, settings }) => ({ homeId, settings }))).catch((error) => {
        console.warn("Mercbot couldn't tell which homes' storage stays; their working copies here wait for the next sweep.", error?.message);
        return null;
      });
      const gone = staying ? held.filter((entry) => !staying.has(entry.homeId)) : [];
      await Promise.all(gone.map((entry) => (mounts.get(entry.homeId) === entry ? stop(entry.homeId, { settling: false }) : null)));
    }
    const names = await fs.readdir(copiesDir).catch(() => []);
    const homes = new Set(names.map((name) => name.replace(/\.mbsync$/u, "")));
    await Promise.all([...homes].filter((homeId) => !mounts.has(homeId) && !starting.has(homeId)).map(removeCopy));
  }

  /** Sweeps now unless a sweep is under way, answering it. */
  function sweep() {
    sweeping ??= sweepNow().finally(() => {
      sweeping = null;
    });
    return sweeping;
  }

  return Object.freeze({
    start() {
      if (!timer) {
        timer = setInterval(() => sweep().catch((error) => console.warn("Sweeping homes' working copies failed; the next sweep tries again.", error?.message)), SWEEP_MS);
        timer.unref();
      }
      return sweep();
    },
    async end() {
      clearInterval(timer);
      timer = null;
      await sweeping?.catch(() => {});
    }
  });
}

/**
 * Each home's own storage, kept here as a working copy through its rclone, in `<data folder>/mounts/<home>` (this
 * server's own, as its files folder is with a bucket, D-91), the files it fetches waiting in `<home>.mbsync`.
 * @param {object} dependencies
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} dependencies.env
 * @param {string} [dependencies.dataDir]
 * @param {(mounted: Array<{ homeId: string, settings: object }>) => Promise<Set<string>>} dependencies.kept which of
 *   these homes' storage, as their mounts were made, is still theirs (storageSettings.js); a sweep stops the others and
 *   removes their copies (D-317)
 * @param {(homeId: string, settings: object, why?: { refused?: string }) => Promise<{ accessToken: string, expiresAt: number | null }>} [dependencies.driveKey]
 *   a key for a home's Google Drive while it's the home's choice, renewed at once when given the key Drive turned
 *   down (storageSettings.js)
 * @param {number} [dependencies.keySeconds] how long a key handed to rclone lasts: rclone, a process of its own, asks
 *   for the next on its own clock, which no test can move, so the toolbox tests hand it a short one
 * @param {boolean} [dependencies.privateAddresses] whether a home's WebDAV storage may be at a private, loopback or
 *   link-local address (D-208, amended: yes on a person's own copy, a NAS at home; `webdavStorage.privateAddresses`).
 *   Off, rclone reaches it only through a gateway (`reach`).
 * @param {typeof startGateway} [dependencies.gateway] how such a gateway starts (tests: one with stand-ins)
 */
export function createRemoteMounts({
  env, dataDir = dataFolder(env), driveKey, kept, keySeconds = KEY_SECONDS, privateAddresses = true, gateway: openGateway = startGateway
}) {
  // Sockets live in a short private folder of this process.
  const sockets = mkdtempSync(path.join(os.tmpdir(), "mbrc-"));
  const copiesDir = path.join(dataDir, "mounts");
  const removeCopy = copyRemovals(copiesDir);
  const mounts = new Map();
  const starting = new Map();
  const sweeps = copySweeps({ copiesDir, mounts, starting, kept, stop, removeCopy });
  // Each Google Drive mount's own key, which its rclone sends to ask for a Drive key, to what that mount knows:
  // { homeId, settings, key (what the home's choice gave, until `until`), handed (the key rclone has now), renewing
  // (a renewal under way), refused (the last key renewed because Drive turned it down), retryAt, backoff, blocked (rclone
  // has no key Drive takes, and gets none before a renewal works or the account is signed in again), handedUntil (on a
  // socket server, D-268: when the key its rclone was handed runs out), swapTo (there, for a mount: hands a renewed key,
  // or none, to a new rclone at once) }.
  const driveMounts = new Map();
  const { tracked, idle } = callsUnderWay();
  // Says a home's mount started renewing a key Drive turned down, to a page waiting to say why (`refusal`).
  const renewals = new EventEmitter().setMaxListeners(0);
  let origin = "";
  let onSocket = false;

  /**
   * rclone's settings for a home's WebDAV storage as the remote `remote`, and `close()` once that rclone is done. Where
   * private addresses are off (D-208, amended) the address was checked when it was saved, but rclone resolves the name
   * again each time it connects, and follows the storage's redirects: so this rclone's every request to the storage goes
   * through a gateway of its own (gateway.js), on loopback with a random key, which resolves each name itself, connects
   * only to the public address it checked, and refuses a redirect to a private one as it refuses any request. A name
   * pointed at a private address after it was saved, or a redirect, reaches nothing there. Only this remote goes through
   * it (rclone's `override.http_proxy`): a Drive in the same run gets its keys as before. `refusedPrivate()`
   * says whether the gateway refused an address that isn't public. On a person's own copy rclone connects itself.
   * A server that listens on a Unix socket (MERCBOT_LISTEN_SOCKET, D-268) binds no TCP port, so its gateway is a socket
   * in this process's private folder, which rclone dials in place of the storage (`unix_socket`): every connection goes
   * to the storage's own host and port once its address is public, so a redirect to another host reaches nothing.
   * @param {object} settings
   * @param {string} [remote]
   */
  async function reach(settings, remote = "PERSON") {
    const variables = await environment(env, settings, remote);
    if (privateAddresses) return { variables, refusedPrivate: () => false, close: async () => {} };
    if (String(env.MERCBOT_LISTEN_SOCKET || "").trim()) {
      const url = new URL(settings.url);
      const socketPath = path.join(sockets, `gw-${randomBytes(6).toString("hex")}.sock`);
      const storage = { host: url.hostname, port: Number(url.port) || (url.protocol === "https:" ? 443 : 80) };
      const gateway = await openGateway({ socketPath, storage });
      let closed = null;
      return {
        variables: { ...variables, [`RCLONE_CONFIG_${remote}_UNIX_SOCKET`]: socketPath },
        refusedPrivate: () => gateway.stats.notPublic > 0,
        close: () => (closed ??= gateway.close().then(() => fs.rm(socketPath, { force: true })))
      };
    }
    const key = randomBytes(32).toString("hex");
    const gateway = await openGateway({ loopback: true, key });
    let closed = null;
    return {
      variables: { ...variables, [`RCLONE_CONFIG_${remote}_OVERRIDE.HTTP_PROXY`]: `http://mercbot:${key}@127.0.0.1:${gateway.port}` },
      refusedPrivate: () => gateway.stats.notPublic > 0,
      close: () => (closed ??= gateway.close())
    };
  }

  /** Checks a home's WebDAV storage before it's saved (checkStorage), through this server's way to it. */
  function check(settings) {
    return checkStorage(env, reach, settings);
  }

  /**
   * This server listens at `address`; its own rclone reaches it there for Drive keys. On a Unix socket (D-268), its
   * path, there's no such address: rclone takes a key's address only over TCP, so there it's handed its keys instead.
   */
  function listening(address) {
    onSocket = typeof address === "string";
    origin = onSocket ? "" : ownOrigin(address, "http");
  }

  /** Why a Drive can't be opened here now, or null. */
  const driveUnreachable = () => (onSocket || origin ? null : new Error("This server isn't listening yet."));

  /**
   * Starts the home's rclone (remote control only, no mount) and its synced tree: a fresh working copy here, filled as
   * its folders are pulled.
   */
  async function start(homeId, settings) {
    const dir = path.join(copiesDir, String(homeId));
    const socket = path.join(sockets, `${homeId}.sock`);
    const drive = settings.kind === "drive";
    if (drive && driveUnreachable()) throw driveUnreachable();
    // What a copy here held before was pushed when it stopped, or is from a server that stopped without it.
    await removeCopy(homeId);
    await fs.mkdir(dir, { recursive: true });
    const driveKeyOf = drive ? randomBytes(32).toString("hex") : null;
    // `asleep` is the watch on its folder while it sleeps; `usedAt` when it was last used or sent a change. On a socket
    // server (D-268) a Drive's `socket` is its current rclone's, `swaps` how many it had, `keyTimer` the swap in its key's
    // last minute, `checkTimer` its look at its key every CHECK_SECONDS, `swapping` a swap under way, and `draining` the
    // rclones swapped out that are finishing their calls, each with what stops it.
    const entry = {
      homeId,
      settings,
      dir,
      socket,
      drive,
      child: null,
      tree: null,
      key: JSON.stringify(settings),
      driveKey: driveKeyOf,
      pushing: null,
      timer: null,
      usedAt: Date.now(),
      asleep: null,
      waking: null,
      stopping: false,
      swaps: 0,
      keyTimer: null,
      checkTimer: null,
      swapping: null,
      draining: new Map()
    };
    if (drive) driveMounts.set(driveKeyOf, { ...driveEntry(homeId, settings), ...(onSocket ? { swapTo: (got) => swap(entry, got) } : {}) });
    // What the rclone swapped out answers is its own: only the current one's turned-down key is renewed.
    // Fetched files, and the copies rclone sends, wait beside the home's folder, never in it, where the home would see them.
    const temporary = `${dir}.mbsync`;
    const remote = rcloneRemote(() => entry.socket, drive ? "person:" : "person:Mercbot", (used) => used === entry.socket && refused(entry), temporary, tracked);
    // A change sent to the storage is use too: the mount sleeps only once IDLE_MS passed with nothing to send.
    for (const name of ["upload", "remove", "makeDir", "removeDir"]) {
      const send = remote[name];
      remote[name] = (...args) => {
        entry.usedAt = Date.now();
        return send(...args);
      };
    }
    entry.tree = createSyncedTree({ root: dir, remote, oneScope: true, temporary });
    try {
      await launch(entry);
    } catch (error) {
      if (drive) driveMounts.delete(driveKeyOf);
      throw error;
    }
    mounts.set(homeId, entry);
    return entry;
  }

  /** Drive turned down the key a home's rclone has. */
  const refused = (entry) => entry.drive && keyRefused(driveMounts.get(entry.driveKey));

  /**
   * Starts the rclone of a home's mount and its push loop, on the mount's socket. An rclone that ends on its own takes
   * the mount with it (the next use starts a fresh one); one stopped to sleep leaves it. On a socket server (D-268) a
   * Drive's rclone is handed the account's key as it starts: none when it's refused (the mount `blocked`) or can't be
   * had now (a later look tries again).
   */
  async function launch(entry) {
    const { drive } = entry;
    const mount = drive ? driveMounts.get(entry.driveKey) : null;
    const handing = drive && onSocket;
    const got = handing ? await keyNow(driveKey, mount) : null;
    const reached = drive ? null : await reach(entry.settings);
    const variables = !drive
      ? reached.variables
      : driveEnvironment(env, entry.settings, handing
        ? { token: handedToken(got.key), tokenUrl: NO_KEY_URL }
        : { token: askingToken(entry.driveKey), tokenUrl: `${origin}${DRIVE_TOKEN_PATH}` });
    await rcd(entry, entry.socket, variables, reached, (child) => {
      entry.child = child;
    });
    if (!drive) await request(entry.socket, "operations/mkdir", { fs: "person:Mercbot", remote: "" }).catch(() => {});
    if (handing) {
      hand(mount, got);
      follow(entry);
    }
    // Saves made by the apps, the desktop and commands go every PUSH_EVERY_MS, as the mount's did a second after.
    entry.timer = setInterval(() => {
      entry.pushing ??= entry.tree.push("").then(() => {
        if (Date.now() - entry.usedAt >= IDLE_MS) putToSleep(entry);
      }, () => {}).finally(() => (entry.pushing = null));
    }, PUSH_EVERY_MS);
    entry.timer.unref();
  }

  /**
   * Starts an rclone for a home's mount on `socket`, answering it once its remote control answers. `adopt` is told of it
   * as it starts; it's the mount's while it's `entry.child`, and its exit then takes the mount away (unless asleep). One
   * that isn't (swapped out, or never taken) only takes its socket file with it.
   */
  async function rcd(entry, socket, variables, reached, adopt = () => {}) {
    const { drive } = entry;
    await fs.rm(socket, { force: true });
    let child;
    try {
      child = spawn(rcloneBinary(env), [
        "rcd", "--config", "/dev/null",
        "--rc-addr", `unix://${socket}`, "--rc-no-auth",
        ...(drive ? standInFlags(env) : [])
      ], {
        env: variables,
        // A Drive's log is read for Drive turning its key down, and goes nowhere else.
        stdio: drive ? ["ignore", "ignore", "pipe"] : "ignore"
      });
    } catch (error) {
      await reached?.close();
      throw error;
    }
    // Its gateway, if it has one, goes with it.
    const ended = () => reached?.close().catch(() => {});
    child.once("error", ended);
    child.once("close", ended);
    if (drive) {
      createInterface({ input: child.stderr }).on("line", (line) => {
        if (entry.child === child && KEY_TURNED_DOWN.test(line)) refused(entry);
      });
    }
    adopt(child);
    child.once("exit", () => {
      if (entry.child !== child) {
        if (socket !== entry.socket) fs.rm(socket, { force: true }).catch(() => {});
        return;
      }
      quiet(entry);
      if (entry.asleep) return;
      if (entry.driveKey) driveMounts.delete(entry.driveKey);
      if (mounts.get(entry.homeId) === entry) mounts.delete(entry.homeId);
    });
    for (let tries = 0; tries < 100 && child.exitCode === null; tries += 1) {
      if (await request(socket, "rc/noop", {}, 2000).then(() => true, () => false)) return child;
      await sleep(150);
    }
    child.kill("SIGKILL");
    throw new Error("Your storage couldn't be opened right now.");
  }

  /** Stops a mount's timers and the rclones it swapped out, as it sleeps, stops or loses its rclone. */
  function quiet(entry) {
    clearInterval(entry.timer);
    clearTimeout(entry.keyTimer);
    clearInterval(entry.checkTimer);
    entry.keyTimer = null;
    entry.checkTimer = null;
    for (const done of [...entry.draining.values()]) done();
  }

  /**
   * A socket server's Drive mount follows its key: swapped in the key's last minute, and every CHECK_SECONDS it reads it
   * again: another key (renewed by another server, signed in again) or none for good (signed out) is handed to a new
   * rclone; one not to be had now leaves the rclone its key.
   */
  function follow(entry) {
    const mount = driveMounts.get(entry.driveKey);
    clearTimeout(entry.keyTimer);
    const swapAt = mount.handedUntil - SWAP_BEFORE_MS;
    // A key good for longer than a timer can wait is followed again when the timer ends, and swapped only in its last minute.
    entry.keyTimer = mount.handedUntil && swapAt > Date.now()
      ? setTimeout(() => (Date.now() < swapAt ? follow(entry) : swap(entry)), delayUntil(swapAt, Date.now()))
      : null;
    entry.keyTimer?.unref();
    if (entry.checkTimer) return;
    entry.checkTimer = setInterval(async () => {
      if (entry.swapping || mount.renewing) return;
      const got = await keyNow(driveKey, mount);
      if (got.key ? got.key.accessToken !== mount.handed : got.refused && mount.handed) swap(entry, got);
      else if (got.refused) mount.blocked = true;
    }, CHECK_SECONDS * 1000);
    entry.checkTimer.unref();
  }

  /**
   * Hands a socket server's Drive mount a new rclone with `got` (keyNow), or with the key read now: it starts on a
   * socket of its own, takes the mount's place once it answers, and the old one finishes its calls (`drain`). A key not
   * to be had now leaves the rclone as it is. One swap at a time; a mount asleep, stopping or relaunched meanwhile keeps
   * what it has.
   */
  function swap(entry, got) {
    const swapping = (entry.swapping ?? Promise.resolve())
      .then(() => swapNow(entry, got))
      .catch((error) => console.warn("A home's Google Drive couldn't be handed its new key; it tries again at its next look.", error?.message))
      .finally(() => {
        if (entry.swapping === swapping) entry.swapping = null;
      });
    entry.swapping = swapping;
    return swapping;
  }

  async function swapNow(entry, given) {
    const mount = driveMounts.get(entry.driveKey);
    const current = entry.child;
    const live = () => mounts.get(entry.homeId) === entry && !entry.asleep && !entry.stopping && entry.child === current;
    if (!mount || !live()) return;
    const got = given ?? await keyNow(driveKey, mount);
    if (!got.key && !got.refused) return;
    // Refused for good: its saves can't arrive, so a reply doesn't wait for them from now on.
    if (got.refused) mount.blocked = true;
    if (!live()) return;
    const socket = path.join(sockets, `${entry.homeId}-${(entry.swaps += 1)}.sock`);
    const child = await rcd(entry, socket, driveEnvironment(env, entry.settings, { token: handedToken(got.key), tokenUrl: NO_KEY_URL }));
    if (!live()) {
      child.kill("SIGTERM");
      if (child.exitCode === null && child.signalCode === null) await once(child, "exit");
      return;
    }
    const old = { child: entry.child, socket: entry.socket, until: mount.handedUntil };
    entry.child = child;
    entry.socket = socket;
    hand(mount, got);
    follow(entry);
    drain(entry, old, idle(old.socket));
  }

  /**
   * A mount nothing used for IDLE_MS, whose last push sent everything, stops its rclone and its push loop; its working
   * copy and what it knows of it stay. A change in the folder (an open computer saving a file) wakes it, as its next
   * use does.
   */
  function putToSleep(entry) {
    if (entry.asleep || entry.stopping || mounts.get(entry.homeId) !== entry) return;
    quiet(entry);
    entry.asleep = watch(entry.dir, { recursive: true }, () => wake(entry).catch(() => {}));
    entry.asleep.on("error", () => wake(entry).catch(() => {}));
    entry.child.kill("SIGTERM");
  }

  /** A sleeping mount starts its rclone and push loop again; a mount awake is only marked used. */
  function wake(entry) {
    entry.usedAt = Date.now();
    if (entry.waking || !entry.asleep) return entry.waking ?? Promise.resolve();
    entry.asleep.close();
    entry.waking = launch(entry).then(() => {
      entry.asleep = null;
    }, (error) => {
      // Still asleep: its working copy stays, and its next use tries again.
      entry.asleep = watch(entry.dir, { recursive: true }, () => wake(entry).catch(() => {}));
      entry.asleep.on("error", () => {});
      throw error;
    }).finally(() => {
      entry.waking = null;
    });
    return entry.waking;
  }

  /** Whether what a Drive mount read is still to be used: read within CHECK_SECONDS, and its key good for a while. */
  const current = (mount) =>
    Boolean(mount.key) && Date.now() < mount.until && (!mount.key.expiresAt || mount.key.expiresAt - Date.now() > (keySeconds + 60) * 1000);

  /**
   * A Drive key for the mount whose rclone sent `mountKey` (its refresh key), as Google's token endpoint answers:
   * `{ access_token, token_type, expires_in }`. Throws DriveKeyError: refused for a key no mount here has, once the
   * account needs signing in again or was removed, or once the home keeps its files elsewhere; otherwise not now.
   * @param {string} mountKey
   */
  async function token(mountKey) {
    const mount = driveMounts.get(String(mountKey || ""));
    if (!mount || !driveKey) throw new DriveKeyError(true);
    if (!current(mount)) {
      try {
        mount.key = await driveKey(mount.homeId, mount.settings);
        mount.until = Date.now() + CHECK_SECONDS * 1000;
        mount.blocked = false;
      } catch (error) {
        mount.key = null;
        const refused = REFUSED.includes(error?.code);
        if (refused) mount.blocked = true;
        throw new DriveKeyError(refused);
      }
    }
    const { accessToken, expiresAt } = mount.key;
    mount.handed = accessToken;
    const left = expiresAt ? Math.floor((expiresAt - Date.now()) / 1000) : keySeconds;
    return { access_token: accessToken, token_type: "Bearer", expires_in: Math.max(1, Math.min(keySeconds, left)) };
  }

  /**
   * Drive turned down the key this mount's rclone has (rclone's log said so): ask for a new one at once, renewed under
   * the account's row lock, so of several servers whose mounts saw it only one asks Google (D-15). Once per key, and
   * after a failure other than Google's refusal, not again for RETRY_FIRST_MS, then twice as long each time, up to
   * RETRY_MOST_MS. A refusal signs the account out (the home then says "Sign in again"), and rclone is refused its next
   * key; a new key reaches rclone when its own runs out, within KEY_SECONDS. On a socket server (D-268) a mount's new
   * key, or none once refused, is handed to a new rclone at once (`swapTo`).
   */
  function keyRefused(mount) {
    const used = mount?.handed;
    if (!used || !driveKey || mount.renewing || mount.refused === used || Date.now() < mount.retryAt) return;
    mount.renewing = driveKey(mount.homeId, mount.settings, { refused: used }).then(
      (key) => {
        Object.assign(mount, { key, until: Date.now() + CHECK_SECONDS * 1000, refused: used, backoff: 0, retryAt: 0, blocked: false });
        mount.swapTo({ key, refused: false, error: null });
      },
      (error) => {
        mount.blocked = true;
        if (REFUSED.includes(error?.code)) {
          Object.assign(mount, { key: null, refused: used, backoff: 0, retryAt: 0 });
          mount.swapTo({ key: null, refused: true, error });
        } else {
          mount.backoff = Math.min(Math.max(mount.backoff * 2, RETRY_FIRST_MS), RETRY_MOST_MS);
          mount.retryAt = Date.now() + mount.backoff;
        }
      }
    ).finally(() => {
      mount.renewing = null;
    });
    renewals.emit(mount.homeId);
  }

  /**
   * Waits, for at most `ms`, until a home's Drive mount here has renewed a key Drive turned down, so a page that just
   * found the home's storage not answering can say "Sign in again" if that renewal was refused. Resolves at once for a
   * home with no Drive mount here.
   * @param {string} homeId
   */
  async function refusal(homeId, ms = 1500) {
    const mount = [...driveMounts.values()].find((each) => each.homeId === String(homeId));
    if (!mount) return;
    // rclone's log line may come a moment after the error it explains; a key already renewed needs no wait.
    if (!mount.renewing && mount.refused !== mount.handed) {
      await once(renewals, String(homeId), { signal: AbortSignal.timeout(ms) }).catch(() => {});
    }
    await mount.renewing;
  }

  /**
   * Runs rclone once for a home's move between storages (fileMoves.js): `args` name the remotes `remotes` sets up by
   * name (a Drive or WebDAV storage's settings; Mercbot's own storage is a local path in `args`). A Drive asks this
   * server for its keys as a mount does, renewed at once when Drive turns one down. rclone's progress (its stats every
   * 2 s) goes to `onStats`; `signal` stops it. Answers its exit code (null when it couldn't run or was stopped), what
   * it printed, and its first errors, which go nowhere else; `started` is false when rclone couldn't be started (or a
   * password made ready for it), whose error is logged and is its one error.
   * On a socket server (D-268) each Drive's key is handed to rclone, which runs until just before the soonest runs out
   * (`--max-duration`, ended softly: RAN_OUT) and then again with fresh keys, a copy skipping what it already copied; and
   * again, at most RERUNS times, after a key Drive turned down was renewed (the last run's isn't: no run is left to use
   * it). The answer is the last run's. A Drive whose key is refused, or can't be had, starts no rclone: the run failed.
   * @param {string} homeId
   * @param {string[]} args
   * @param {Record<string, object>} remotes by rclone's remote name: "src" for `src:`
   * @param {{ onStats?: (stats: object) => void, signal?: AbortSignal }} [how]
   * @returns {Promise<{ code: number | null, stdout: string, errors: string[], started: boolean }>}
   */
  async function transfer(homeId, args, remotes, { onStats = () => {}, signal } = {}) {
    const drives = [];
    const gateways = [];
    const variables = { PATH: env.PATH };
    // Node's own words, such as "spawn rclone ENOENT": never the settings, which only the environment holds.
    const notStarted = (error) => {
      const said = String(error?.message || error).slice(0, 300);
      console.warn("rclone couldn't start for a home's files.", homeId, said);
      return { code: null, stdout: "", errors: [said], started: false };
    };
    const runOnce = (extra = [], handed = {}, renews = true) => runRclone(env, args, extra, { ...variables, ...handed }, {
      onStats, signal, notStarted, turnedDown: () => renews && drives.forEach(({ mount }) => keyRefused(mount))
    });
    try {
      for (const [remote, settings] of Object.entries(remotes)) {
        if (settings.kind !== "drive") {
          let reached;
          try {
            reached = await reach(settings, remote.toUpperCase());
          } catch (error) {
            return notStarted(error);
          }
          gateways.push(reached);
          Object.assign(variables, reached.variables);
          continue;
        }
        if (driveUnreachable()) throw driveUnreachable();
        const key = randomBytes(32).toString("hex");
        const mount = driveEntry(homeId, settings);
        driveMounts.set(key, mount);
        drives.push({ key, mount, remote: remote.toUpperCase() });
        if (!onSocket) Object.assign(variables, driveEnvironment(env, settings, { token: askingToken(key), tokenUrl: `${origin}${DRIVE_TOKEN_PATH}` }, remote.toUpperCase()));
      }
      if (!onSocket || !drives.length) return await runOnce();
      for (let reruns = 0; ;) {
        const keys = await Promise.all(drives.map(({ mount }) => keyNow(driveKey, mount)));
        const none = keys.find((got) => !got.key);
        if (none) return { code: null, stdout: "", errors: [String(none.error?.message || none.error).slice(0, 300)], started: true };
        const handed = {};
        drives.forEach(({ mount, remote }, at) => {
          hand(mount, keys[at]);
          Object.assign(handed, driveEnvironment(env, mount.settings, { token: handedToken(keys[at].key), tokenUrl: NO_KEY_URL }, remote));
        });
        const soonest = Math.min(...keys.map(({ key }) => key.expiresAt || Infinity));
        const limit = Number.isFinite(soonest)
          ? ["--max-duration", `${Math.max(1, Math.floor((soonest - SWAP_BEFORE_MS - Date.now()) / 1000))}s`, "--cutoff-mode", "soft"]
          : [];
        const ran = await runOnce(limit, handed, reruns < RERUNS);
        if (!ran.started || signal?.aborted) return ran;
        await Promise.all(drives.map(({ mount }) => mount.renewing));
        if (ran.code === RAN_OUT) continue;
        const renewed = drives.some(({ mount }) =>
          mount.refused === mount.handed && Boolean(mount.key) && mount.key.accessToken !== mount.handed);
        if (!renewed || reruns >= RERUNS) return ran;
        reruns += 1;
      }
    } finally {
      for (const { key } of drives) driveMounts.delete(key);
      await Promise.all(gateways.map((reached) => reached.close().catch(() => {})));
    }
  }

  /**
   * The home's storage as a folder here, with the synced tree that keeps it (`{ dir, tree }`), starting its rclone if
   * needed (again if the settings changed, or once a stop under way, whose copy is going, is done).
   */
  async function folder(homeId, settings) {
    const key = String(homeId);
    const entry = mounts.get(key);
    if (entry?.key === JSON.stringify(settings) && !entry.stopping && (entry.asleep || entry.child.exitCode === null)) {
      await wake(entry);
      return { dir: entry.dir, tree: entry.tree };
    }
    if (!starting.has(key)) {
      starting.set(key, (async () => {
        if (entry) await stop(key);
        return start(key, settings);
      })().finally(() => starting.delete(key)));
    }
    const started = await starting.get(key);
    return { dir: started.dir, tree: started.tree };
  }

  /**
   * Waits until what changed in the home's folder here has reached its storage (at most `ms`), unless its Drive is
   * `blocked`: its saves can't arrive before a renewal works or the account is signed in again, so a reply or a shutdown
   * doesn't wait for them; they stay here, and the next push sends them.
   */
  async function settle(homeId, ms = SETTLE_MS) {
    const entry = mounts.get(String(homeId));
    if (!entry) return;
    // A save made a moment ago may not have woken a sleeping mount yet.
    if (!(await wake(entry).then(() => true, () => false))) return;
    const blocked = () => Boolean(driveMounts.get(entry.driveKey)?.blocked);
    const deadline = Date.now() + ms;
    while (Date.now() < deadline && !blocked()) {
      await entry.pushing;
      // The wait ends with the push: a timer left running would hold a stopping server up to SETTLE_MS.
      let late = null;
      const pushed = await Promise.race([
        entry.tree.push("").then(() => true, () => false),
        new Promise((resolve) => (late = setTimeout(resolve, Math.max(0, deadline - Date.now()), false)))
      ]).finally(() => clearTimeout(late));
      if (pushed) return;
      await sleep(500);
    }
  }

  /**
   * Stops a home's storage here and removes its working copy (D-317). Its saves reach the storage first (`settle`),
   * unless `settling` is false: the storage is gone (`sweep`), so they have nowhere to go. A second stop while one runs
   * is the same stop.
   * @param {string} homeId
   * @param {{ settling?: boolean }} [how]
   */
  function stop(homeId, { settling = true } = {}) {
    const entry = mounts.get(String(homeId));
    return entry ? (entry.stopped ??= stopNow(entry, settling)) : Promise.resolve();
  }

  async function stopNow(entry, settling) {
    const { homeId } = entry;
    entry.stopping = true;
    await entry.waking?.catch(() => {});
    await entry.swapping;
    // Asleep, it sent everything, and anything changed since would have woken it.
    if (entry.asleep) {
      entry.asleep.close();
    } else {
      clearInterval(entry.timer);
      clearTimeout(entry.keyTimer);
      clearInterval(entry.checkTimer);
      if (settling) await settle(homeId);
      entry.child.kill("SIGTERM");
    }
    // Stopped means its rclones have exited (one put to sleep, or swapped out, may still be exiting): nothing of it
    // outlives the stop, its copy included.
    const left = [entry.child, ...entry.draining.keys()];
    quiet(entry);
    await Promise.all(left.filter((child) => child.exitCode === null && child.signalCode === null).map((child) => once(child, "exit")));
    if (entry.driveKey) driveMounts.delete(entry.driveKey);
    // Its rclone's end may have taken it away already, and a use since then started the home again, in its own copy.
    const ours = mounts.get(homeId) === entry;
    if (ours) mounts.delete(homeId);
    if (ours || (!mounts.has(homeId) && !starting.has(homeId))) await removeCopy(homeId);
  }

  async function closeAll() {
    await sweeps.end();
    await Promise.all([...mounts.keys()].map((homeId) => stop(homeId).catch(() => {})));
    await fs.rm(sockets, { recursive: true, force: true });
  }

  return Object.freeze({
    listening,
    check,
    folder,
    token,
    refusal,
    transfer,
    settle,
    stop,
    startSweeping: sweeps.start,
    closeAll
  });
}
